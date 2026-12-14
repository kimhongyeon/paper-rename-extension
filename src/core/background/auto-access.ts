import type { Area } from '../vault/vault';

// 외부 자동 보강에 동의했지만 권한·잠금 때문에 멈춘 작업 한 건만 팝업과 연결한다.
// 대기 중인 원문·암호·키를 저장하거나 포트로 보내지 않는다. 수락 전에 닫으면 취소한다.
export type AccessTask = 'page' | 'pdf' | 'scan';
export type DownloadTask = 'download' | 'download-scan';
type PopupTask = AccessTask | DownloadTask;
export const ACCESS_PORT = 'auto-ai-access';
interface Connection {
  postMessage(value: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export function createAutoAccess(open: () => Promise<void>) {
  let pending: { task: PopupTask; finish(accepted: boolean): void; connected: boolean } | undefined;
  return {
    request(task: PopupTask): Promise<boolean> {
      if (pending) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => finish(false), task.startsWith('download') ? 10_000 : 120_000);
        function finish(accepted: boolean) {
          if (pending?.finish !== finish) return;
          clearTimeout(timeout);
          pending = undefined;
          resolve(accepted);
        }
        pending = { task, finish, connected: false };
        void open().catch(() => finish(false));
      });
    },
    connect(port: Connection) {
      const current = pending;
      if (!current || current.connected) return;
      current.connected = true;
      port.onDisconnect.addListener(() => current.finish(false));
      port.onMessage.addListener((value) =>
        current.finish(value === (current.task.startsWith('download') ? 'shown' : 'continue')),
      );
      port.postMessage(current.task);
    },
  };
}

const DOWNLOAD_SHOWN = 'builtinDownloadPromptShown';

/** 이 기기에서 페이지·PDF가 안내 한 번을 공유한다. 창을 띄우지 못하면 다음 기회에 다시 시도한다. */
export function createDownloadOffer(local: Pick<Area, 'get' | 'set'>, show: (task: DownloadTask) => Promise<boolean>) {
  let pending = false;
  let shown = false;
  return async (eligible: () => Promise<boolean>, scan = false) => {
    if (shown || pending) return;
    pending = true;
    try {
      shown = (await local.get(DOWNLOAD_SHOWN))[DOWNLOAD_SHOWN] === true;
      if (!shown && (await eligible()) && (await show(scan ? 'download-scan' : 'download'))) {
        shown = true;
        await local.set({ [DOWNLOAD_SHOWN]: true });
      }
    } catch {
      // 안내 실패가 서지 분석이나 다운로드를 막지 않게 한다.
    } finally {
      pending = false;
    }
  };
}
