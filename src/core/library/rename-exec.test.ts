// @vitest-environment node
// 6.5(PLAN.md 12.1 결과·12.4 안전장치): 이름 바꾸기 실행. 가짜 폴더는 APFS처럼 대소문자·NFC를 무시하고 move()·create:true가
// 경고 없이 덮어쓴다(tests/helpers/fake-fs.ts). 덮어쓰기·삭제·폴더 탈출이 없는지, 기록이 남는지 본다.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createFolderStore } from './folder-store';
import type { DirLike } from './fs-handles';
import { classify, ensureFolder, renameEntry, runRenames, type RenameJob } from './rename-exec';
import { createRenameJournal, type RenameJournal } from './rename-journal';
import type { NameLimits } from './rename-plan';
import { createFakeFs, type FakeFsHooks } from '../../../tests/helpers/fake-fs';

const LIMITS: NameLimits = { maxChars: 180, maxBytes: 235 };
const NFD = '논문'.normalize('NFD');

function fs(hooks: FakeFsHooks = {}) {
  const fake = createFakeFs(hooks);
  return { fake, root: fake.root as unknown as DirLike };
}

function domError(name: string) {
  const error = new Error(name);
  error.name = name;
  return error;
}

describe('renameEntry', () => {
  it.each([true, false])('번호를 붙인 결과가 원본이면 원본을 건드리지 않는다 (noMove=%s)', async (noMove) => {
    const { fake, root } = fs({ noMove });
    fake.put('논문.pdf', 'KEEP');
    fake.put(`${NFD} (2).PDF`, 'ORIGINAL');
    const result = await renameEntry(root, `${NFD} (2).PDF`, '논문.pdf', LIMITS);
    expect(fake.read('논문 (2).pdf')).toBe('ORIGINAL');
    expect(fake.read('논문.pdf')).toBe('KEEP');
    expect(result).toEqual({ ok: false, reason: 'unchanged' });
  });

  it('move()로 바꾸고 디스크 이름을 돌려준다(내용 그대로)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    expect(await renameEntry(root, 'a.pdf', 'New Title.pdf', LIMITS)).toEqual({
      ok: true,
      from: 'a.pdf',
      to: 'New Title.pdf',
      method: 'move',
      counter: false,
    });
    expect(fake.list()).toEqual(['New Title.pdf']);
    expect(fake.read('New Title.pdf')).toBe('A');
  });

  it('같은 이름(대소문자 다름)이 있으면 덮어쓰지 않고 (2)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('Target.pdf', 'KEEP');
    expect(await renameEntry(root, 'a.pdf', 'target.pdf', LIMITS)).toMatchObject({
      ok: true,
      to: 'target (2).pdf',
      counter: true,
    });
    expect(fake.read('Target.pdf')).toBe('KEEP');
    expect(fake.list()).toEqual(['Target.pdf', 'target (2).pdf']);
  });

  it('NFD 이름이 있으면 NFC로 바꾸려는 같은 이름도 겹친다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put(`${NFD}.pdf`, 'KEEP');
    expect(await renameEntry(root, 'a.pdf', '논문.pdf', LIMITS)).toMatchObject({ ok: true, to: '논문 (2).pdf' });
    expect(fake.read(`${NFD}.pdf`)).toBe('KEEP');
  });

  it('하위 폴더 이름과도 겹치지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('Same.pdf/inner.pdf', 'X');
    expect(await renameEntry(root, 'a.pdf', 'same.pdf', LIMITS)).toMatchObject({ ok: true, to: 'same (2).pdf' });
  });

  it('대소문자만 다르면 바꾸지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    expect(await renameEntry(root, 'a.pdf', 'A.PDF', LIMITS)).toEqual({ ok: false, reason: 'unchanged' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('바꾸기 직전에 폴더를 다시 읽는다(미리보기 뒤에 생긴 같은 이름)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('new.pdf', 'LATE');
    expect(await renameEntry(root, 'a.pdf', 'New.pdf', LIMITS)).toMatchObject({ to: 'New (2).pdf' });
    expect(fake.read('new.pdf')).toBe('LATE');
  });

  it('move 뒤 원래 이름이 남아 있으면 성공으로 보지 않는다', async () => {
    const { fake, root } = fs({ moveCopies: true });
    fake.put('a.pdf', 'A');
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'error' });
    expect(fake.read('a.pdf')).toBe('A');
  });

  it('없는 파일은 not-found, 아무것도 만들지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf');
    expect(await renameEntry(root, 'a.pdf', 'x.pdf', LIMITS)).toEqual({ ok: false, reason: 'not-found' });
    expect(fake.list()).toEqual(['b.pdf']);
  });

  it('권한이 없으면 permission(그대로)', async () => {
    const { fake, root } = fs({ permission: 'prompt' });
    fake.put('a.pdf');
    expect(await renameEntry(root, 'a.pdf', 'x.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('크롬이 막는 이름은 name-not-allowed(복사로 넘어가지 않는다)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    expect(await renameEntry(root, 'a.pdf', '../x.pdf', LIMITS)).toEqual({ ok: false, reason: 'name-not-allowed' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  describe('move()가 없거나 실패하면 복사 → 확인 → 원본 제거', () => {
    it('복사 직전 원본이 목록에서 사라지면 사본을 만들지 않는다', async () => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', 'CONTENT');
      let reads = 0;
      const changed: DirLike = {
        ...root,
        async *entries() {
          reads++;
          if (reads === 1) yield* root.entries();
        },
      };
      expect(await renameEntry(changed, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'not-found' });
      expect(fake.list()).toEqual(['a.pdf']);
      expect(fake.read('a.pdf')).toBe('CONTENT');
    });

    it.each(['NEW', 'REPLACEMENT'])('복사 중 원래 경로에 새로 생긴 파일(%s)은 지우지 않는다', async (data) => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', 'OLD');
      const get = root.getFileHandle.bind(root);
      root.getFileHandle = async (name, options) => {
        if (options?.create) fake.put('a.pdf', data);
        return get(name, options);
      };
      const result = await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS);
      expect(fake.read('a.pdf')).toBe(data);
      expect(result).toEqual({ ok: false, reason: 'verify-failed' });
      expect(fake.list()).toEqual(['a.pdf']);
    });

    it('move 없음: 복사본을 만들고 원본을 지운다', async () => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', 'CONTENT');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({
        ok: true,
        to: 'b.pdf',
        method: 'copy',
      });
      expect(fake.list()).toEqual(['b.pdf']);
      expect(fake.read('b.pdf')).toBe('CONTENT');
    });

    it('복사도 같은 이름(대소문자 다름)에 쓰지 않는다(create:true는 기존 파일에 쓴다)', async () => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', 'A');
      fake.put('B.pdf', 'KEEP');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({ ok: true, to: 'b (2).pdf' });
      expect(fake.read('B.pdf')).toBe('KEEP');
      expect(fake.read('b (2).pdf')).toBe('A');
    });

    it('move가 다른 이유로 실패하면 복사로 한다', async () => {
      const { fake, root } = fs({ moveError: () => domError('UnknownError') });
      fake.put('a.pdf', 'A');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({ ok: true, method: 'copy' });
      expect(fake.list()).toEqual(['b.pdf']);
    });

    it('move가 사용 중 오류면 복사하지 않는다(사본이 남을 틈을 만들지 않는다)', async () => {
      const copies: string[] = [];
      const { fake, root } = fs({ moveError: () => domError('NoModificationAllowedError') });
      fake.put('a.pdf', 'A');
      const spy = root.getFileHandle.bind(root);
      root.getFileHandle = async (name, options) => {
        if (options?.create) copies.push(name);
        return spy(name, options);
      };
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'busy' });
      expect(copies).toEqual([]);
      expect(fake.list()).toEqual(['a.pdf']);
    });

    it('move가 권한 오류면 복사하지 않는다', async () => {
      const { fake, root } = fs({ moveError: () => domError('NotAllowedError') });
      fake.put('a.pdf', 'A');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
      expect(fake.list()).toEqual(['a.pdf']);
    });

    it('확인 실패면 복사본을 지우고 원본은 그대로', async () => {
      const { fake, root } = fs({ noMove: true, corruptWrite: true });
      fake.put('a.pdf', 'CONTENT');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'verify-failed' });
      expect(fake.list()).toEqual(['a.pdf']);
      expect(fake.read('a.pdf')).toBe('CONTENT');
    });

    it('원본을 지우지 못하면(다른 프로그램이 엶) 복사본을 지우고 busy', async () => {
      const { fake, root } = fs({
        noMove: true,
        removeError: (name) => (name === 'a.pdf' ? domError('NoModificationAllowedError') : null),
      });
      fake.put('a.pdf', 'CONTENT');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'busy' });
      expect(fake.list()).toEqual(['a.pdf']);
    });
  });
});

function memoryJournal(failAt?: 'begin' | 'finish') {
  const rows = new Map<number, Record<string, unknown>>();
  let next = 1;
  const journal: RenameJournal = {
    async begin(entry) {
      if (failAt === 'begin') throw new Error('db');
      rows.set(next, { ...entry, state: 'pending' });
      return next++;
    },
    async finish(id, entry) {
      if (failAt === 'finish') throw new Error('db');
      rows.set(id, { ...entry, state: 'done' });
    },
    async drop(id) {
      rows.delete(id);
    },
  };
  return { journal, rows };
}

describe('파일 시스템 오류 복구', () => {
  it.each(['read', 'create'] as const)(
    '복사본을 만들기 전 %s 오류가 나면 기존 파일과 원본을 보존한다',
    async (step) => {
      const { fake, root } = fs({ noMove: true });
      fake.put('a.pdf', '원본');
      fake.put('b.pdf', '기존');
      const entries = root.entries.bind(root);
      if (step === 'read') {
        root.entries = async function* () {
          for await (const [name, handle] of entries()) {
            if (name === 'a.pdf' && handle.kind === 'file') {
              handle.getFile = async () => {
                throw domError('NotAllowedError');
              };
            }
            yield [name, handle];
          }
        };
      } else {
        const getFileHandle = root.getFileHandle.bind(root);
        root.getFileHandle = async (name, options) => {
          if (options?.create) throw domError('NotAllowedError');
          return getFileHandle(name, options);
        };
      }
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
      expect(fake.list()).toEqual(['a.pdf', 'b.pdf']);
      expect(fake.read('a.pdf')).toBe('원본');
      expect(fake.read('b.pdf')).toBe('기존');
    },
  );

  it.each([false, true])(
    '이동 후 대상이 목록에 보이지 않으면 성공으로 기록하지 않는다(move 없음: %s)',
    async (noMove) => {
      const { fake, root } = fs({ noMove });
      fake.put('a.pdf', '원본');
      const entries = root.entries.bind(root);
      root.entries = async function* () {
        for await (const entry of entries()) {
          // 파일은 디스크에 있지만 운영체제 목록이 아직 새 이름을 돌려주지 않는 상황.
          if (entry[0] !== 'b.pdf') yield entry;
        }
      };
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'error' });
      expect(fake.read('b.pdf')).toBe('원본');
      expect(fake.list()).toEqual(['b.pdf']);
    },
  );

  it('move가 실제 이동 후 오류를 내도 디스크 결과를 확인해 중복 복사하지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    const entries = root.entries.bind(root);
    root.entries = async function* () {
      for await (const [name, handle] of entries()) {
        if (name === 'a.pdf' && handle.kind === 'file' && handle.move) {
          const move = handle.move.bind(handle);
          handle.move = async (...args) => {
            await move(...args);
            throw domError('UnknownError');
          };
        }
        yield [name, handle];
      }
    };
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toMatchObject({ ok: true, to: 'b.pdf', method: 'move' });
    expect(fake.list()).toEqual(['b.pdf']);
    expect(fake.read('b.pdf')).toBe('원본');
  });

  it('사용 중 오류 뒤 이동 결과를 확인하지 못해도 복사하지 않고 원본을 보존한다', async () => {
    const { fake, root } = fs({ moveError: () => domError('NoModificationAllowedError') });
    fake.put('a.pdf', '원본');
    const entries = root.entries.bind(root);
    let reads = 0;
    root.entries = async function* () {
      reads++;
      if (reads === 2) throw domError('UnknownError');
      yield* entries();
    };
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'busy' });
    expect(fake.list()).toEqual(['a.pdf']);
    expect(fake.read('a.pdf')).toBe('원본');
  });

  it('복사 후 원본 제거 권한이 사라지면 사본을 지우고 원본을 보존한다', async () => {
    const { fake, root } = fs({
      noMove: true,
      removeError: (name) => (name === 'a.pdf' ? domError('NotAllowedError') : null),
    });
    fake.put('a.pdf', '원본');
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
    expect(fake.list()).toEqual(['a.pdf']);
    expect(fake.read('a.pdf')).toBe('원본');
  });

  it('쓰기 중단과 사본 정리까지 실패해도 원본은 지우지 않는다', async () => {
    const { fake, root } = fs({
      noMove: true,
      removeError: (name) => (name === 'b.pdf' ? domError('UnknownError') : null),
    });
    fake.put('a.pdf', '원본');
    const getFileHandle = root.getFileHandle.bind(root);
    root.getFileHandle = async (name, options) => {
      const handle = await getFileHandle(name, options);
      if (name === 'b.pdf') {
        handle.createWritable = async () => ({
          write: async () => {
            throw domError('UnknownError');
          },
          close: async () => {},
          abort: async () => {
            throw domError('UnknownError');
          },
        });
      }
      return handle;
    };
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'error' });
    expect(fake.read('a.pdf')).toBe('원본');
    expect(fake.list()).toEqual(['a.pdf', 'b.pdf']);
  });
  it('없는 파일과 사용 권한 오류를 구분한다', () => {
    expect(classify(domError('NotFoundError'))).toBe('not-found');
    expect(classify(domError('SecurityError'))).toBe('permission');
    expect(classify(domError('InvalidStateError'))).toBe('busy');
  });

  it('폴더 조회가 실패하면 원본을 건드리지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    root.entries = async function* () {
      yield* [];
      throw domError('NotAllowedError');
    };
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'permission' });
    expect(fake.read('a.pdf')).toBe('원본');
  });

  it('폴더 이름에 기존 파일이 있으면 폴더 생성을 거부한다', async () => {
    const { fake, root } = fs();
    fake.put('2024', '원본');
    await expect(ensureFolder(root, '2024')).rejects.toMatchObject({ name: 'TypeMismatchError' });
    expect(fake.read('2024')).toBe('원본');
  });

  it('이미 있는 폴더는 디스크 이름으로 재사용한다', async () => {
    const { fake, root } = fs();
    fake.put('Reports/a.pdf', '원본');
    expect(await ensureFolder(root, 'reports')).toMatchObject({ name: 'Reports', created: false });
    expect(fake.read('Reports/a.pdf')).toBe('원본');
  });

  it('새 폴더가 직후 목록에 보이지 않아도 생성된 핸들과 요청한 이름을 사용한다', async () => {
    const { fake, root } = fs();
    const entries = root.entries.bind(root);
    root.entries = async function* () {
      for await (const entry of entries()) {
        if (entry[0] !== '2024') yield entry;
      }
    };
    const result = await ensureFolder(root, '2024');
    expect(result).toMatchObject({ name: '2024', created: true });
    expect(fake.list()).toEqual(['2024']);
    const file = await result.dir.getFileHandle('test.pdf', { create: true });
    expect(file.kind).toBe('file');
    expect(fake.list('2024')).toEqual(['test.pdf']);
  });

  it('복사 중 쓰기에 실패하면 새 파일을 지우고 원본을 보존한다', async () => {
    const { fake, root } = fs({ noMove: true });
    fake.put('a.pdf', '원본');
    const getFileHandle = root.getFileHandle.bind(root);
    let aborted = false;
    root.getFileHandle = async (name, options) => {
      const handle = await getFileHandle(name, options);
      if (name === 'b.pdf') {
        handle.createWritable = async () => ({
          write: async () => {
            throw domError('UnknownError');
          },
          close: async () => {},
          abort: async () => {
            aborted = true;
          },
        });
      }
      return handle;
    };
    expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS)).toEqual({ ok: false, reason: 'error' });
    expect(aborted).toBe(true);
    expect(fake.list()).toEqual(['a.pdf']);
    expect(fake.read('a.pdf')).toBe('원본');
  });

  it('권한 확인이 실패하면 작업 기록과 파일을 변경하지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    root.queryPermission = async () => {
      throw domError('UnknownError');
    };
    const { journal, rows } = memoryJournal();
    const result = await runRenames([{ id: 'a', dir: root, dirPath: [], current: 'a.pdf', desired: 'b.pdf' }], {
      root,
      journal,
      runId: 'run',
      pickedAt: 1,
      limits: LIMITS,
    });
    expect(result).toEqual({ outcomes: [], stopped: 'permission' });
    expect(rows.size).toBe(0);
    expect(fake.read('a.pdf')).toBe('원본');
  });

  it.each(['NotAllowedError', 'UnknownError'])('대상 폴더 생성이 %s로 실패하면 파일을 보존한다', async (errorName) => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    root.getDirectoryHandle = async () => {
      throw domError(errorName);
    };
    const { journal, rows } = memoryJournal();
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'b.pdf',
          createIn: { parent: root, parentPath: [], name: '2024' },
        },
      ],
      { root, journal, runId: 'run', pickedAt: 1, limits: LIMITS },
    );
    const reason = errorName === 'NotAllowedError' ? 'permission' : 'error';
    expect(result).toEqual({
      outcomes: [{ id: 'a', ok: false, reason }],
      stopped: reason === 'permission' ? 'permission' : null,
    });
    expect(rows.size).toBe(0);
    expect(fake.read('a.pdf')).toBe('원본');
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it.each(['NotAllowedError', 'UnknownError'])(
    '대상 폴더 조회가 %s로 실패하면 기록을 만들지 않고 원본을 보존한다',
    async (name) => {
      const { fake, root } = fs();
      fake.put('a.pdf', '원본');
      root.entries = async function* () {
        yield* [];
        throw domError(name);
      };
      const { journal, rows } = memoryJournal();
      const result = await runRenames(
        [
          {
            id: 'a',
            dir: root,
            dirPath: [],
            current: 'a.pdf',
            desired: 'b.pdf',
            createIn: { parent: root, parentPath: [], name: '2024' },
          },
        ],
        { root, journal, runId: 'run', pickedAt: 1, limits: LIMITS },
      );
      const reason = name === 'NotAllowedError' ? 'permission' : 'error';
      expect(result).toEqual({
        outcomes: [{ id: 'a', ok: false, reason }],
        stopped: reason === 'permission' ? 'permission' : null,
      });
      expect(rows.size).toBe(0);
      expect(fake.read('a.pdf')).toBe('원본');
      expect(fake.list()).toEqual(['a.pdf']);
    },
  );

  it('폴더 생성 기록을 완료하지 못하면 파일 이동을 중단한다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    const { journal, rows } = memoryJournal('finish');
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'b.pdf',
          createIn: { parent: root, parentPath: [], name: '2024' },
        },
      ],
      { root, journal, runId: 'run', pickedAt: 1, limits: LIMITS },
    );
    expect(result).toEqual({ outcomes: [], stopped: 'journal' });
    expect(fake.read('a.pdf')).toBe('원본');
    expect(fake.list()).toEqual(['2024', 'a.pdf']);
    expect([...rows.values()]).toMatchObject([{ state: 'pending', op: 'mkdir' }]);
  });

  it('폴더 생성과 실패 기록 정리가 모두 실패해도 원본을 옮기지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    root.getDirectoryHandle = async () => {
      throw domError('UnknownError');
    };
    const { journal, rows } = memoryJournal();
    journal.drop = async () => {
      throw new Error('journal unavailable');
    };
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'b.pdf',
          createIn: { parent: root, parentPath: [], name: '2024' },
        },
      ],
      { root, journal, runId: 'run', pickedAt: 1, limits: LIMITS },
    );
    expect(result).toEqual({ outcomes: [{ id: 'a', ok: false, reason: 'error' }], stopped: null });
    expect(fake.list()).toEqual(['a.pdf']);
    expect(fake.read('a.pdf')).toBe('원본');
    expect([...rows.values()]).toMatchObject([{ state: 'pending', op: 'mkdir' }]);
  });
});

describe('runRenames', () => {
  const jobsFor = (root: DirLike, list: [string, string][], dirPath: string[] = []): RenameJob[] =>
    list.map(([current, desired], i) => ({ id: String(i), dir: root, dirPath, current, desired }));
  const base = (root: DirLike, journal: RenameJournal) => ({
    root,
    journal,
    runId: 'run-1',
    pickedAt: 5,
    limits: LIMITS,
    now: () => 9,
  });

  it('미리 목적지 이름을 읽지 못해도 실행 직전에 충돌을 확인한다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', '원본');
    fake.put('b.pdf', '기존');
    const entries = root.entries.bind(root);
    let reads = 0;
    root.entries = async function* () {
      reads++;
      if (reads === 1) throw domError('UnknownError');
      yield* entries();
    };
    const { journal, rows } = memoryJournal();
    const result = await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']]), base(root, journal));
    expect(result.outcomes).toMatchObject([{ ok: true, to: 'b (2).pdf', counter: true }]);
    expect(fake.read('b.pdf')).toBe('기존');
    expect(fake.read('b (2).pdf')).toBe('원본');
    expect([...rows.values()]).toMatchObject([{ state: 'done', to: 'b (2).pdf' }]);
  });

  it('바꾼 것은 done(디스크 이름), 못 바꾼 것은 기록을 지우고 다음 파일로 간다', async () => {
    // b는 move가 실패하고 복사 뒤 원본 제거도 실패한다(다른 프로그램이 연 파일)
    const { fake, root } = fs({
      moveError: (from) => (from === 'b.pdf' ? domError('UnknownError') : null),
      removeError: (name) => (name === 'b.pdf' ? domError('NoModificationAllowedError') : null),
    });
    fake.put('a.pdf', 'A');
    fake.put('b.pdf', 'B');
    fake.put('c.pdf', 'C');
    const { journal, rows } = memoryJournal();
    const seen: string[] = [];
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'Alpha.pdf'],
        ['b.pdf', 'Beta.pdf'],
        ['c.pdf', 'alpha.pdf'],
      ]),
      { ...base(root, journal), onResult: (o) => seen.push(o.id) },
    );
    expect(result.stopped).toBeNull();
    expect(result.outcomes.map((o) => (o.ok ? o.to : o.reason))).toEqual(['Alpha.pdf', 'busy', 'alpha (2).pdf']);
    expect(seen).toEqual(['0', '1', '2']);
    expect([...rows.values()]).toEqual([
      { runId: 'run-1', pickedAt: 5, dir: [], from: 'a.pdf', to: 'Alpha.pdf', at: 9, state: 'done' },
      { runId: 'run-1', pickedAt: 5, dir: [], from: 'c.pdf', to: 'alpha (2).pdf', at: 9, state: 'done' },
    ]);
    expect(fake.list()).toEqual(['Alpha.pdf', 'alpha (2).pdf', 'b.pdf']);
  });

  it('바꾸기 전에 기록(pending)을 적는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    const { journal, rows } = memoryJournal();
    const states: unknown[] = [];
    const watched: RenameJournal = {
      ...journal,
      async begin(entry) {
        const id = await journal.begin(entry);
        states.push({ ...rows.get(id), files: fake.list() });
        return id;
      },
    };
    await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']], ['sub']), base(root, watched));
    expect(states).toEqual([
      {
        runId: 'run-1',
        pickedAt: 5,
        dir: ['sub'],
        from: 'a.pdf',
        to: 'b.pdf',
        at: 9,
        state: 'pending',
        files: ['a.pdf'],
      },
    ]);
  });

  it('기록을 못 적으면 바꾸지 않고 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    const result = await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']]), base(root, memoryJournal('begin').journal));
    expect(result).toEqual({ outcomes: [], stopped: 'journal' });
    expect(fake.list()).toEqual(['a.pdf']);
  });

  it('바꾼 뒤 기록을 못 적으면 그 결과를 알리고 멈춘다(pending은 남는다)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    fake.put('b.pdf');
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'x.pdf'],
        ['b.pdf', 'y.pdf'],
      ]),
      base(root, memoryJournal('finish').journal),
    );
    expect(result.stopped).toBe('journal');
    expect(result.outcomes).toHaveLength(1);
    expect(fake.list()).toEqual(['b.pdf', 'x.pdf']);
  });

  it('권한이 granted가 아니면 아무것도 하지 않고 멈춘다', async () => {
    const { fake, root } = fs({ permission: 'prompt' });
    fake.put('a.pdf');
    expect(await runRenames(jobsFor(root, [['a.pdf', 'b.pdf']]), base(root, memoryJournal().journal))).toEqual({
      outcomes: [],
      stopped: 'permission',
    });
  });

  it('도중에 권한 오류가 나면 남은 파일을 하지 않는다', async () => {
    const { fake, root } = fs({ moveError: () => domError('NotAllowedError') });
    fake.put('a.pdf');
    fake.put('b.pdf');
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'x.pdf'],
        ['b.pdf', 'y.pdf'],
      ]),
      base(root, memoryJournal().journal),
    );
    expect(result.stopped).toBe('permission');
    expect(result.outcomes).toHaveLength(1);
  });

  it('취소하면 다음 파일 전에 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    fake.put('b.pdf');
    const controller = new AbortController();
    const result = await runRenames(
      jobsFor(root, [
        ['a.pdf', 'x.pdf'],
        ['b.pdf', 'y.pdf'],
      ]),
      { ...base(root, memoryJournal().journal), signal: controller.signal, onResult: () => controller.abort() },
    );
    expect(result.stopped).toBe('aborted');
    expect(fake.list()).toEqual(['b.pdf', 'x.pdf']);
  });
});

describe('이름 변경 기록(IndexedDB)', () => {
  it('pending → done, drop은 지운다', async () => {
    const journal = createRenameJournal(new IDBFactory());
    const entry = { runId: 'r', pickedAt: 1, dir: ['하위'], from: 'a.pdf', to: 'b.pdf', at: 2 };
    const id = await journal.begin(entry);
    expect(await journal.list()).toEqual([{ ...entry, state: 'pending' }]);
    await journal.finish(id, { ...entry, to: 'B.pdf', at: 3 });
    const other = await journal.begin({ ...entry, from: 'c.pdf' });
    await journal.drop(other);
    expect(await journal.list()).toEqual([{ ...entry, to: 'B.pdf', at: 3, state: 'done' }]);
  });

  it('판 1(6.2) DB를 올려도 고른 폴더가 남는다', async () => {
    const factory = new IDBFactory();
    await new Promise<void>((resolve) => {
      const req = factory.open('paper-rename-library', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('folders');
      req.onsuccess = () => {
        const tx = req.result.transaction('folders', 'readwrite');
        tx.objectStore('folders').put(
          { handle: { kind: 'directory', name: '논문' }, name: '논문', pickedAt: 7 },
          'root',
        );
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
      };
    });
    await createRenameJournal(factory).begin({ runId: 'r', pickedAt: 7, dir: [], from: 'a', to: 'b', at: 1 });
    expect(await createFolderStore(factory).load()).toMatchObject({ name: '논문', pickedAt: 7 });
  });
});

describe('다른 폴더로 옮기기(6.6)', () => {
  const dest = (fake: ReturnType<typeof createFakeFs>, path: string) => ({
    dir: fake.dir(path) as unknown as DirLike,
    dirPath: path.split('/'),
  });

  it('move(폴더, 이름)로 옮긴다. 같은 이름이어도 옮기고, 옮길 폴더 쪽 디스크 이름을 돌려준다', async () => {
    const { fake, root } = fs();
    fake.put('Paper.pdf', 'A');
    fake.put('2024/other.pdf');
    expect(await renameEntry(root, 'Paper.pdf', 'Paper.pdf', LIMITS, dest(fake, '2024'))).toEqual({
      ok: true,
      from: 'Paper.pdf',
      to: 'Paper.pdf',
      method: 'move',
      counter: false,
      toDirPath: ['2024'],
    });
    expect(fake.list()).toEqual(['2024']);
    expect(fake.list('2024')).toEqual(['Paper.pdf', 'other.pdf']);
    expect(fake.read('2024/Paper.pdf')).toBe('A');
  });

  it('옮길 폴더에 같은 이름(대소문자·NFD 다름)이 있으면 덮어쓰지 않고 (2). 원래 폴더의 이름은 겹침으로 보지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('Title.pdf', 'HERE');
    fake.put('논문/TITLE.pdf', 'KEEP');
    fake.put(`논문/${NFD}.pdf`, 'KEEP2');
    expect(await renameEntry(root, 'a.pdf', 'title.pdf', LIMITS, dest(fake, '논문'))).toMatchObject({
      ok: true,
      to: 'title (2).pdf',
      counter: true,
    });
    expect(await renameEntry(root, 'Title.pdf', '논문.pdf', LIMITS, dest(fake, '논문'))).toMatchObject({
      to: '논문 (2).pdf',
    });
    expect(fake.read('논문/TITLE.pdf')).toBe('KEEP');
    expect(fake.read(`논문/${NFD}.pdf`)).toBe('KEEP2');
    expect(fake.list()).toEqual(['논문']);
  });

  it('옮길 폴더에 지금 이름과 같은 파일이 있으면 그것도 겹친다(자기 자리가 아니다)', async () => {
    const { fake, root } = fs();
    fake.put('Paper.pdf', 'A');
    fake.put('2024/Paper.pdf', 'KEEP');
    expect(await renameEntry(root, 'Paper.pdf', 'Paper.pdf', LIMITS, dest(fake, '2024'))).toMatchObject({
      to: 'Paper (2).pdf',
    });
    expect(fake.read('2024/Paper.pdf')).toBe('KEEP');
  });

  it('옮기기 직전에 옮길 폴더를 다시 읽는다(미리보기 뒤에 생긴 같은 이름)', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    const to = dest(fake, '2024');
    fake.put('2024/NEW.pdf', 'KEEP');
    expect(await renameEntry(root, 'a.pdf', 'new.pdf', LIMITS, to)).toMatchObject({ to: 'new (2).pdf' });
    expect(fake.read('2024/NEW.pdf')).toBe('KEEP');
  });

  it('move가 없으면 옮길 폴더에 복사 → 확인 → 원본 제거(복사도 같은 이름에 쓰지 않는다)', async () => {
    const { fake, root } = fs({ noMove: true });
    fake.put('a.pdf', 'A');
    fake.put('2024/X.pdf', 'KEEP');
    expect(await renameEntry(root, 'a.pdf', 'x.pdf', LIMITS, dest(fake, '2024'))).toMatchObject({
      ok: true,
      to: 'x (2).pdf',
      method: 'copy',
      toDirPath: ['2024'],
    });
    expect(fake.list()).toEqual(['2024']);
    expect(fake.read('2024/X.pdf')).toBe('KEEP');
    expect(fake.read('2024/x (2).pdf')).toBe('A');
  });

  it('복사 확인에 실패하거나 원본을 못 지우면 옮길 폴더의 복사본을 지우고 원본은 그대로', async () => {
    for (const hooks of [
      { noMove: true, corruptWrite: true },
      {
        noMove: true,
        removeError: (name: string) => (name === 'a.pdf' ? domError('NoModificationAllowedError') : null),
      },
    ]) {
      const { fake, root } = fs(hooks);
      fake.put('a.pdf', 'A');
      fake.put('2024/keep.pdf');
      expect(await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS, dest(fake, '2024'))).toMatchObject({ ok: false });
      expect(fake.list()).toEqual(['2024', 'a.pdf']);
      expect(fake.list('2024')).toEqual(['keep.pdf']);
      expect(fake.read('a.pdf')).toBe('A');
    }
  });

  it('move가 원본을 남기면 성공으로 보지 않는다', async () => {
    const { fake, root } = fs({ moveCopies: true, moveError: () => null });
    fake.put('a.pdf', 'A');
    const result = await renameEntry(root, 'a.pdf', 'b.pdf', LIMITS, dest(fake, '2024'));
    expect(result.ok).toBe(false);
    expect(fake.read('a.pdf')).toBe('A');
  });
});

describe('runRenames: 옮기기와 새 폴더(6.6)', () => {
  const base = (root: DirLike, journal: RenameJournal) => ({
    root,
    journal,
    runId: 'run-2',
    pickedAt: 5,
    limits: LIMITS,
    now: () => 9,
  });

  it('옮긴 것은 toDir와 함께 done. 새 폴더는 만들기 전에 기록(op: mkdir)하고, 두 번째 파일은 만든 폴더를 쓴다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('b.pdf', 'B');
    fake.put('c.pdf', 'C');
    fake.put('2023/old.pdf');
    const { journal, rows } = memoryJournal();
    const createIn = { parent: root, parentPath: [], name: '2024' };
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'A.pdf',
          to: { dir: fake.dir('2023') as unknown as DirLike, dirPath: ['2023'] },
        },
        { id: 'b', dir: root, dirPath: [], current: 'b.pdf', desired: 'Bee.pdf', createIn },
        { id: 'c', dir: root, dirPath: [], current: 'c.pdf', desired: 'Cee.pdf', createIn },
      ],
      base(root, journal),
    );
    expect(result.stopped).toBeNull();
    expect(result.outcomes.map((o) => (o.ok ? [o.toDirPath, o.to] : o.reason))).toEqual([
      [['2023'], 'A.pdf'],
      [['2024'], 'Bee.pdf'],
      [['2024'], 'Cee.pdf'],
    ]);
    expect([...rows.values()]).toEqual([
      { runId: 'run-2', pickedAt: 5, dir: [], toDir: ['2023'], from: 'a.pdf', to: 'A.pdf', at: 9, state: 'done' },
      { runId: 'run-2', pickedAt: 5, dir: [], op: 'mkdir', from: '2024', to: '2024', at: 9, state: 'done' },
      { runId: 'run-2', pickedAt: 5, dir: [], toDir: ['2024'], from: 'b.pdf', to: 'Bee.pdf', at: 9, state: 'done' },
      { runId: 'run-2', pickedAt: 5, dir: [], toDir: ['2024'], from: 'c.pdf', to: 'Cee.pdf', at: 9, state: 'done' },
    ]);
    expect(fake.list()).toEqual(['2023', '2024']);
    expect(fake.list('2024')).toEqual(['Bee.pdf', 'Cee.pdf']);
  });

  it('그 사이 같은 이름(대소문자 다름) 폴더가 생겼으면 그것을 쓰고 mkdir을 적지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    fake.put('Reports/x.pdf', 'KEEP');
    const { journal, rows } = memoryJournal();
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'x.pdf',
          createIn: { parent: root, parentPath: [], name: 'reports' },
        },
      ],
      base(root, journal),
    );
    expect(result.outcomes[0]).toMatchObject({ ok: true, to: 'x (2).pdf', toDirPath: ['Reports'] });
    expect([...rows.values()].map((r) => r.op ?? 'file')).toEqual(['file']);
    expect(fake.read('Reports/x.pdf')).toBe('KEEP');
  });

  it('같은 이름의 파일이 있어 폴더를 못 만들면 그 줄만 실패하고 다음 파일로 간다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('b.pdf', 'B');
    fake.put('2024', 'FILE');
    const { journal, rows } = memoryJournal();
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'A.pdf',
          createIn: { parent: root, parentPath: [], name: '2024' },
        },
        { id: 'b', dir: root, dirPath: [], current: 'b.pdf', desired: 'Bee.pdf' },
      ],
      base(root, journal),
    );
    expect(result.outcomes.map((o) => (o.ok ? o.to : o.reason))).toEqual(['error', 'Bee.pdf']);
    expect(fake.read('2024')).toBe('FILE');
    expect(fake.read('a.pdf')).toBe('A');
    expect([...rows.values()]).toHaveLength(1);
  });

  it('mkdir 기록을 못 적으면 폴더를 만들지 않고 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf');
    const { journal } = memoryJournal();
    const result = await runRenames(
      [
        {
          id: 'a',
          dir: root,
          dirPath: [],
          current: 'a.pdf',
          desired: 'A.pdf',
          createIn: { parent: root, parentPath: [], name: '2024' },
        },
      ],
      { ...base(root, journal), journal: { ...journal, begin: async () => Promise.reject(new Error('quota')) } },
    );
    expect(result).toEqual({ outcomes: [], stopped: 'journal' });
    expect(fake.list()).toEqual(['a.pdf']);
  });
});

describe('기록의 pending 이름(6.6)', () => {
  it('실행 직전에 옮길 곳을 다시 읽어 번호까지 정한 이름을 적는다(다른 파일의 이름을 가리키지 않는다). 번호는 바라는 이름과 견준다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('b.pdf', 'B');
    fake.put('Title.pdf', 'KEEP');
    fake.put('2024/Title.pdf', 'KEEP2');
    const { journal } = memoryJournal();
    const pending: unknown[] = [];
    const result = await runRenames(
      [
        { id: 'a', dir: root, dirPath: [], current: 'a.pdf', desired: 'title.pdf' },
        {
          id: 'b',
          dir: root,
          dirPath: [],
          current: 'b.pdf',
          desired: 'Other.pdf',
          to: { dir: fake.dir('2024') as unknown as DirLike, dirPath: ['2024'] },
        },
        { id: 'c', dir: root, dirPath: [], current: 'Title.pdf', desired: 'title.pdf' },
      ],
      {
        root,
        journal: { ...journal, begin: async (entry) => (pending.push([entry.from, entry.to]), journal.begin(entry)) },
        runId: 'r',
        pickedAt: 1,
        limits: LIMITS,
      },
    );
    expect(pending).toEqual([
      ['a.pdf', 'title (2).pdf'],
      ['b.pdf', 'Other.pdf'],
      ['Title.pdf', 'title.pdf'],
    ]);
    expect(result.outcomes.map((o) => (o.ok ? [o.to, o.counter] : o.reason))).toEqual([
      ['title (2).pdf', true],
      ['Other.pdf', false],
      'unchanged',
    ]);
    expect(fake.read('Title.pdf')).toBe('KEEP');
  });
});

it('복사본 크기가 다르거나 뒤쪽 블록만 다르더라도 원본을 보존한다', async () => {
  for (const truncate of [true, false]) {
    const { fake, root } = fs({ noMove: true });
    const size = 4 * 1024 * 1024 + 1;
    fake.put('large.pdf', new Uint8Array(size));
    const get = root.getFileHandle.bind(root);
    root.getFileHandle = async (name, options) => {
      const handle = await get(name, options);
      if (options?.create) {
        const bytes = new Uint8Array(truncate ? 1 : size);
        bytes[bytes.length - 1] = 1;
        handle.getFile = async () => new File([bytes], name);
      }
      return handle;
    };
    expect(await renameEntry(root, 'large.pdf', 'copy.pdf', LIMITS)).toEqual({ ok: false, reason: 'verify-failed' });
    expect(fake.list()).toEqual(['large.pdf']);
  }
});
