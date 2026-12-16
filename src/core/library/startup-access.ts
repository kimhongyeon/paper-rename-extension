// 브라우저를 다시 열었을 때 고른 폴더의 권한이 남아 있는지 적어 둔다(PLAN.md 12.1 결과, 6.2).
// 화면에서는 "지금 허용됨"이 이번 세션 한정인지 "방문할 때마다 허용"인지 알 수 없다. 브라우저 시작 때(확장 탭이
// 열리기 전) 서비스 워커에서 본 권한이 'granted'면 지속 권한이다. runtime.onStartup은 명령줄로 올린 확장 등에서 오지
// 않아(6.2 실측), 세션 저장소에 표시를 두고 세션마다 워커가 처음 뜰 때 한 번 본다. 다운로드 후 자동 보정(6.9)도 이 값을 본다.
import { folderAccess, type FolderAccess, type FolderStore } from './folder-store';

export const LIBRARY_STARTUP_ACCESS_KEY = 'libraryStartupAccess';
export const INBOX_STARTUP_ACCESS_KEY = 'organizerInboxStartupAccess';
export const LIBRARY_STARTUP_CHECKED_KEY = 'libraryStartupChecked';

export interface StartupAccess {
  /** 이 기록이 어느 선택에 대한 것인지(다른 폴더를 고르면 맞지 않는다) */
  pickedAt: number;
  access: FolderAccess;
  at: number;
}

export function parseStartupAccess(value: unknown): StartupAccess | null {
  const v = value as StartupAccess | undefined;
  if (!v || typeof v.pickedAt !== 'number' || typeof v.at !== 'number') return null;
  if (!['granted', 'prompt', 'denied', 'error'].includes(v.access)) return null;
  return v;
}

interface LocalArea {
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

/** 브라우저 시작 때 한 번(runtime.onStartup). 폴더가 없으면 기록을 지운다 */
export async function recordStartupAccess(
  store: Pick<FolderStore, 'load'>,
  local: LocalArea,
  now = Date.now(),
  key = LIBRARY_STARTUP_ACCESS_KEY,
): Promise<StartupAccess | null> {
  const folder = await store.load().catch(() => null);
  if (!folder) {
    await local.remove(key);
    return null;
  }
  const record: StartupAccess = { pickedAt: folder.pickedAt, access: await folderAccess(folder.handle), at: now };
  await local.set({ [key]: record });
  return record;
}

interface SessionArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/** 이 브라우저 세션에서 처음 뜬 워커일 때만 기록한다(워커가 잠들었다 깨어날 때마다 다시 보지 않는다) */
export async function recordStartupAccessOnce(
  store: Pick<FolderStore, 'load'>,
  local: LocalArea,
  session: SessionArea,
  now = Date.now(),
  key = LIBRARY_STARTUP_ACCESS_KEY,
): Promise<StartupAccess | null | 'skipped'> {
  const checked = key === LIBRARY_STARTUP_ACCESS_KEY ? LIBRARY_STARTUP_CHECKED_KEY : key + 'Checked';
  if ((await session.get(checked))[checked]) return 'skipped';
  await session.set({ [checked]: true });
  return recordStartupAccess(store, local, now, key);
}
