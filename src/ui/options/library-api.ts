// 옵션 "폴더 정리" 탭이 쓰는 브라우저 기능(PLAN.md 12.4, 6.2). 화면은 이 인터페이스만 알고 시험은 가짜를 넘긴다.
import { browser } from 'wxt/browser';
import {
  createFolderStore,
  folderAccess,
  requestFolderAccess,
  type FolderAccess,
  type FolderHandle,
  type StoredFolder,
} from '../../core/library/folder-store';
import { RESUME_ORGANIZER } from '../../core/library/organizer-config';
import {
  INBOX_STARTUP_ACCESS_KEY,
  LIBRARY_STARTUP_ACCESS_KEY,
  parseStartupAccess,
  type StartupAccess,
} from '../../core/library/startup-access';

export type PickResult =
  { ok: true; folder: StoredFolder } | { ok: false; reason: 'aborted' | 'unsupported' | 'error' };

export interface LibraryApi {
  load(): Promise<StoredFolder | null>;
  access(handle: FolderHandle): Promise<FolderAccess>;
  startup(): Promise<StartupAccess | null>;
  watchStartup?(onChange: () => void): () => void;
  /** 폴더 선택 창. 클릭 처리 안에서 **기다리는 것 없이 맨 먼저** 불러야 한다(사용자 동작이 필요하다) */
  pick(persist?: boolean): Promise<PickResult>;
  /** 권한 요청. pick과 같이 클릭 처리의 맨 처음에 */
  request(handle: FolderHandle): Promise<FolderAccess>;
  clear(): Promise<void>;
}

type Picker = (options: { mode: 'readwrite'; id: string; startIn: 'downloads' }) => Promise<FolderHandle>;

export function createBrowserLibraryApi(
  store = createFolderStore(),
  picker: Picker | undefined = (globalThis as { showDirectoryPicker?: Picker }).showDirectoryPicker,
  pickerId = 'paper-rename-library',
): LibraryApi {
  return {
    load: () => store.load(),
    access: folderAccess,
    watchStartup(onChange) {
      const listener = (changes: Record<string, unknown>, area: string) => {
        if (
          (area === 'local' && (LIBRARY_STARTUP_ACCESS_KEY in changes || INBOX_STARTUP_ACCESS_KEY in changes)) ||
          (area === 'session' && RESUME_ORGANIZER in changes)
        )
          onChange();
      };
      browser.storage.onChanged.addListener(listener);
      return () => browser.storage.onChanged.removeListener(listener);
    },
    async startup() {
      try {
        return parseStartupAccess(
          (await browser.storage.local.get(LIBRARY_STARTUP_ACCESS_KEY))[LIBRARY_STARTUP_ACCESS_KEY],
        );
      } catch {
        return null;
      }
    },
    pick(persist = true) {
      if (typeof picker !== 'function') return Promise.resolve({ ok: false, reason: 'unsupported' });
      // 창을 먼저 연다(여기 전에 await가 있으면 사용자 동작을 잃는다)
      let picking: Promise<FolderHandle>;
      try {
        picking = picker.call(globalThis, { mode: 'readwrite', id: pickerId, startIn: 'downloads' });
      } catch (error) {
        return Promise.resolve({
          ok: false,
          reason: (error as { name?: string } | null)?.name === 'AbortError' ? 'aborted' : 'error',
        });
      }
      return picking.then(
        async (handle) => {
          // The picker grants activation again when it resolves. Request before saving in IndexedDB.
          await requestFolderAccess(handle);
          if (!persist) return { ok: true as const, folder: { handle, name: handle.name, pickedAt: Date.now() } };
          return store.save(handle).then(
            (folder): PickResult => ({ ok: true, folder }),
            (): PickResult => ({ ok: false, reason: 'error' }),
          );
        },
        (error: unknown): PickResult => ({
          ok: false,
          reason: (error as { name?: string } | null)?.name === 'AbortError' ? 'aborted' : 'error',
        }),
      );
    },
    request: requestFolderAccess,
    clear: () => store.clear(),
  };
}
