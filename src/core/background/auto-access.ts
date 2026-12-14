// 외부 자동 보강에 동의했지만 권한·잠금 때문에 멈춘 작업 한 건만 팝업과 연결한다.
// 대기 중인 원문·암호·키를 저장하거나 포트로 보내지 않는다. 수락 전에 닫으면 취소한다.
export type AccessTask = 'page' | 'pdf' | 'scan';
export const ACCESS_PORT = 'auto-ai-access';
interface Connection {
  postMessage(value: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export function createAutoAccess(open: () => Promise<void>) {
  let pending: { task: AccessTask; finish(accepted: boolean): void; connected: boolean } | undefined;
  return {
    request(task: AccessTask): Promise<boolean> {
      if (pending) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const timeout = setTimeout(() => finish(false), 120_000);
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
      port.onMessage.addListener((value) => current.finish(value === 'continue'));
      port.postMessage(current.task);
    },
  };
}
