// 폴더 정리 화면이 보일 상태(PLAN.md 12.1 결과, 6.2). 지금 권한과 브라우저 시작 때의 기록으로 정한다.
import type { FolderAccess, StoredFolder } from './folder-store';
import type { StartupAccess } from './startup-access';

export type FolderStatus =
  /** 고른 폴더가 없다 */
  | 'none'
  /** 브라우저를 다시 열어도 권한이 남았다(방문할 때마다 허용) */
  | 'persistent'
  /** 지금은 허용. 확장 탭을 모두 닫으면 풀릴 수 있다 */
  | 'session'
  /** 권한을 다시 받아야 한다. 브라우저를 다시 연 뒤라면 "방문할 때마다 허용"을 고를 수 있다 */
  | 'needs-permission'
  /** 거부했거나 핸들을 쓸 수 없다(폴더가 사라짐 등). 다시 고른다 */
  | 'unusable';

export function folderStatus(
  folder: StoredFolder | null,
  access: FolderAccess | null,
  startup: StartupAccess | null,
): FolderStatus {
  if (!folder) return 'none';
  if (access === 'granted') {
    const sameFolder = startup?.pickedAt === folder.pickedAt;
    return sameFolder && startup?.access === 'granted' ? 'persistent' : 'session';
  }
  if (access === 'prompt') return 'needs-permission';
  return 'unusable';
}
