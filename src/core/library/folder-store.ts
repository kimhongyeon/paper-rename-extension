// 폴더 정리(PLAN.md 12.1·12.4, 6.2): 사용자가 고른 폴더의 핸들을 IndexedDB에 둔다. 핸들은 structured clone으로만
// 저장된다(storage.local에는 넣을 수 없다). 확장 화면과 서비스 워커가 같은 출처라 같은 DB를 본다.
// 6.1 실측(정식 크롬 158): 처음 고를 때 받는 권한은 확장 탭을 모두 닫으면 바로 풀린다. 브라우저를 다시 연 뒤
// 권한을 다시 요청할 때만 "방문할 때마다 허용"이 나오고, 그렇게 허용하면 탭 없이 서비스 워커에서도 쓴다.
// 콘텐츠 스크립트에는 들어가지 않는다(check:build).

/** 쓰는 만큼만 적은 디렉터리 핸들(시험에서 가짜를 넘긴다) */
export interface FolderHandle {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
}

export interface StoredFolder {
  handle: FolderHandle;
  /** 고른 폴더 이름(전체 경로는 알 수 없다) */
  name: string;
  pickedAt: number;
}

/** 지금 이 문맥에서의 쓰기 권한. 'error'는 핸들이 망가졌거나(폴더가 사라짐 등) 물어볼 수 없을 때 */
export type FolderAccess = 'granted' | 'prompt' | 'denied' | 'error';

export const LIBRARY_DB_NAME = 'paper-rename-library';
const STORE = 'folders';
const ROOT_KEY = 'root';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function isStoredFolder(value: unknown): value is StoredFolder {
  const v = value as StoredFolder | undefined;
  return Boolean(
    v && typeof v.name === 'string' && typeof v.pickedAt === 'number' && v.handle && v.handle.kind === 'directory',
  );
}

export function createFolderStore(factory: IDBFactory = globalThis.indexedDB) {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(LIBRARY_DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opened = null;
        reject(req.error);
      };
    });
    return opened;
  };
  const tx = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);

  return {
    /** 저장된 폴더. 없거나 모양이 틀리면 null */
    async load(): Promise<StoredFolder | null> {
      const value = await request((await tx('readonly')).get(ROOT_KEY));
      return isStoredFolder(value) ? value : null;
    },
    async save(handle: FolderHandle, now = Date.now()): Promise<StoredFolder> {
      const folder: StoredFolder = { handle, name: handle.name, pickedAt: now };
      await request((await tx('readwrite')).put(folder, ROOT_KEY));
      return folder;
    },
    /** 연결을 끊는다(크롬이 기억하는 권한은 크롬 설정에서 지운다) */
    async clear(): Promise<void> {
      await request((await tx('readwrite')).delete(ROOT_KEY));
    },
  };
}

export type FolderStore = ReturnType<typeof createFolderStore>;

/** 이 문맥에서의 쓰기 권한(묻지 않는다) */
export async function folderAccess(handle: FolderHandle): Promise<FolderAccess> {
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'error';
  }
}

/** 권한을 요청한다. 확장 화면의 클릭 처리 안에서 맨 먼저 불러야 한다(서비스 워커에서는 창을 띄울 수 없다) */
export async function requestFolderAccess(handle: FolderHandle): Promise<FolderAccess> {
  try {
    return await handle.requestPermission({ mode: 'readwrite' });
  } catch {
    return 'error';
  }
}
