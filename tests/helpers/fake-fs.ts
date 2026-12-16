// 가짜 디렉터리 핸들(PLAN.md 12.1 결과·6.10). 실제 APFS + 크롬이 하는 위험한 동작을 그대로 흉내 낸다. 점잖은 가짜면
// "덮어쓰지 않는다" 시험이 아무것도 증명하지 못한다.
// - 이름 찾기는 NFC + 대소문자 무시: getFileHandle('paper.pdf')가 'Paper.pdf'를 찾고, create:true로 쓰면 그 내용을 덮어쓴다.
// - move(새 이름)·move(폴더, 새 이름)는 옮길 곳에 같은 이름이 있으면 경고 없이 덮어쓴다.
// - 돌려준 핸들의 name은 디스크 이름이 아니라 넘긴 문자열 그대로.
// - createWritable은 닫을 때 반영. abort하면 내용은 버리지만 create:true로 만든 빈 파일은 남는다.
// - 크롬이 막는 이름(.., /, \, 빈 이름, 끝 점·공백, :)은 TypeError.

const key = (name: string) => name.normalize('NFC').toLowerCase();

function domError(name: string, message = name): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

function checkName(name: string) {
  if (!name || name === '.' || name === '..' || /[/\\:]/.test(name) || /[. ]$/.test(name))
    throw new TypeError('Name is not allowed.');
}

interface FileNode {
  kind: 'file';
  name: string;
  data: Uint8Array;
  lastModified: number;
}
interface DirNode {
  kind: 'directory';
  name: string;
  children: Map<string, FileNode | DirNode>;
}

export interface FakeFsHooks {
  /** move()가 없는 크롬처럼 */
  noMove?: boolean;
  /** Chrome 백그라운드에서는 move(이름)만으로는 목적지 쓰기 권한을 확인할 수 없다. */
  requireMoveDirectory?: boolean;
  /** move를 이 오류로 실패시킨다(이름 → 오류) */
  moveError?: (from: string, to: string) => Error | null;
  /** removeEntry를 실패시킨다(다른 프로그램이 연 파일) */
  removeError?: (name: string) => Error | null;
  /** 쓰기를 망친다(복사 검증 실패) */
  corruptWrite?: boolean;
  /** move가 원본을 남기고 사본만 만든다(성공으로 보면 안 되는 이상한 경우) */
  moveCopies?: boolean;
  /** 권한 */
  permission?: PermissionState;
}

let clock = 1_700_000_000_000;

export interface FakeDir {
  readonly kind: 'directory';
  readonly name: string;
  entries(): AsyncIterableIterator<[string, FakeDir | FakeFile]>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFile>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDir>;
  removeEntry(name: string): Promise<void>;
  queryPermission(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
}

export interface FakeFile {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob | ArrayBuffer | Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  move?(nameOrDir: string | FakeDir, name?: string): Promise<void>;
}

export function createFakeFs(hooks: FakeFsHooks = {}) {
  const root: DirNode = { kind: 'directory', name: 'root', children: new Map() };
  const nodeOf = new WeakMap<object, DirNode>();

  function fileHandle(parent: DirNode, passedName: string): FakeFile {
    let dir = parent;
    // 핸들은 디스크의 노드를 따라간다(이름이 바뀌어도 같은 파일)
    const node = dir.children.get(key(passedName));
    if (!node || node.kind !== 'file') throw domError('NotFoundError');
    const current: FileNode = node;
    const handle: FakeFile = {
      kind: 'file',
      name: passedName,
      async getFile() {
        if (dir.children.get(key(current.name)) !== current) throw domError('NotFoundError');
        return new File([current.data.slice()], current.name, { lastModified: current.lastModified });
      },
      async createWritable() {
        let chunks: Uint8Array[] = [];
        return {
          async write(data) {
            const bytes =
              data instanceof Blob
                ? new Uint8Array(await data.arrayBuffer())
                : new Uint8Array(data instanceof ArrayBuffer ? data : data.slice());
            chunks.push(bytes);
          },
          async close() {
            const size = chunks.reduce((n, c) => n + c.length, 0);
            const out = new Uint8Array(size);
            let offset = 0;
            for (const c of chunks) {
              out.set(c, offset);
              offset += c.length;
            }
            if (hooks.corruptWrite && out.length) out[0] = (out[0] as number) ^ 0xff;
            current.data = out;
            current.lastModified = ++clock;
          },
          async abort() {
            chunks = [];
          },
        };
      },
    };
    if (!hooks.noMove)
      handle.move = async (nameOrDir: string | FakeDir, name?: string) => {
        if (hooks.requireMoveDirectory && typeof nameOrDir === 'string') throw domError('NotAllowedError');
        const to = typeof nameOrDir === 'string' ? nameOrDir : (name as string);
        const destNode = typeof nameOrDir === 'string' ? dir : nodeOf.get(nameOrDir);
        if (!destNode) throw domError('TypeMismatchError');
        if (hooks.permission && hooks.permission !== 'granted') throw domError('NotAllowedError');
        checkName(to);
        const error = hooks.moveError?.(current.name, to);
        if (error) throw error;
        if (dir.children.get(key(current.name)) !== current) throw domError('NotFoundError');
        if (hooks.moveCopies) {
          destNode.children.set(key(to), { ...current, name: to });
          return;
        }
        dir.children.delete(key(current.name));
        // 같은 이름이 있으면 경고 없이 덮어쓴다(12.1 결과)
        current.name = to;
        destNode.children.set(key(to), current);
        dir = destNode;
      };
    return handle;
  }

  function dirHandle(node: DirNode): FakeDir {
    const handle: FakeDir = {
      kind: 'directory',
      name: node.name,
      async *entries() {
        for (const child of [...node.children.values()])
          yield [child.name, child.kind === 'file' ? fileHandle(node, child.name) : dirHandle(child)];
      },
      async getFileHandle(name, options) {
        checkName(name);
        const found = node.children.get(key(name));
        if (found && found.kind !== 'file') throw domError('TypeMismatchError');
        if (!found) {
          if (!options?.create) throw domError('NotFoundError');
          if (hooks.permission && hooks.permission !== 'granted') throw domError('NotAllowedError');
          node.children.set(key(name), { kind: 'file', name, data: new Uint8Array(), lastModified: ++clock });
        }
        // 찾은 파일(대소문자·정규화가 달라도)의 핸들. name은 넘긴 그대로
        return fileHandle(node, name);
      },
      async getDirectoryHandle(name, options) {
        checkName(name);
        const found = node.children.get(key(name));
        if (found && found.kind !== 'directory') throw domError('TypeMismatchError');
        if (found) return dirHandle(found);
        if (!options?.create) throw domError('NotFoundError');
        if (hooks.permission && hooks.permission !== 'granted') throw domError('NotAllowedError');
        const created: DirNode = { kind: 'directory', name, children: new Map() };
        node.children.set(key(name), created);
        return dirHandle(created);
      },
      async removeEntry(name) {
        if (hooks.permission && hooks.permission !== 'granted') throw domError('NotAllowedError');
        const error = hooks.removeError?.(name);
        if (error) throw error;
        if (!node.children.delete(key(name))) throw domError('NotFoundError');
      },
      async queryPermission() {
        return hooks.permission ?? 'granted';
      },
      async requestPermission() {
        return hooks.permission ?? 'granted';
      },
    };
    nodeOf.set(handle, node);
    return handle;
  }

  function nodeAt(path: string[]): DirNode {
    let node = root;
    for (const part of path) {
      let next = node.children.get(key(part));
      if (!next) {
        next = { kind: 'directory', name: part, children: new Map() };
        node.children.set(key(part), next);
      }
      if (next.kind !== 'directory') throw new Error('not a dir');
      node = next;
    }
    return node;
  }

  return {
    hooks,
    root: dirHandle(root),
    /** 파일을 놓는다(경로는 '/'로) */
    put(path: string, data: Uint8Array | string = path) {
      const parts = path.split('/');
      const name = parts.pop() as string;
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      nodeAt(parts).children.set(key(name), { kind: 'file', name, data: bytes, lastModified: ++clock });
    },
    /** 폴더 핸들(경로는 '/'로, 없으면 만든다) */
    dir(path: string): FakeDir {
      return dirHandle(nodeAt(path ? path.split('/') : []));
    },
    /** 폴더 안의 디스크 이름들(정렬) */
    list(path = ''): string[] {
      return [...nodeAt(path ? path.split('/') : []).children.values()].map((c) => c.name).sort();
    },
    /** 파일 내용(글) */
    read(path: string): string | null {
      const parts = path.split('/');
      const name = parts.pop() as string;
      const node = nodeAt(parts).children.get(key(name));
      return node && node.kind === 'file' ? new TextDecoder().decode(node.data) : null;
    },
  };
}
