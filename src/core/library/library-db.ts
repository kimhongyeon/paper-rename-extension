// 폴더 정리의 IndexedDB(PLAN.md 12.4). 고른 폴더 핸들(folders, 6.2)과 이름 변경 기록(journal, 6.5 — 되돌리기는 6.8)을 둔다.
// 확장 화면과 서비스 워커가 같은 출처라 같은 DB를 본다. 판 1(6.2)에는 folders만 있었다.
export const LIBRARY_DB_NAME = 'paper-rename-library';
export const LIBRARY_DB_VERSION = 2;
export const FOLDERS_STORE = 'folders';
export const JOURNAL_STORE = 'journal';

export function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** DB를 연다(없는 저장소를 만든다). 실패하면 다음 호출에서 다시 연다 */
export function libraryDbOpener(factory: IDBFactory = globalThis.indexedDB): () => Promise<IDBDatabase> {
  let opened: Promise<IDBDatabase> | null = null;
  return () => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(LIBRARY_DB_NAME, LIBRARY_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FOLDERS_STORE)) db.createObjectStore(FOLDERS_STORE);
        if (!db.objectStoreNames.contains(JOURNAL_STORE)) db.createObjectStore(JOURNAL_STORE, { autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opened = null;
        reject(req.error);
      };
    });
    return opened;
  };
}
