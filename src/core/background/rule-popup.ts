import type { Area } from '../vault/vault';

type Tab = { id?: number; url?: string; windowId: number };
type Draft = { url: string; at: number; result?: { automatic?: boolean; ok?: boolean } };

// 제안은 팝업이 읽을 때까지 세션에 남는다. 탭·창 전환 중에는 포커스를 빼앗지 않고 돌아올 때 다시 확인한다.
export function createRulePopup(deps: {
  session: Pick<Area, 'get'>;
  current(): Promise<Tab | undefined>;
  enabled(url: string): Promise<boolean>;
  open(windowId: number): Promise<void>;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const schedule = (retry = false) => {
    const token = ++generation;
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        void show(token).catch(() => {
          if (!retry && token === generation) schedule(true);
        });
      },
      retry ? 500 : 150,
    );
  };
  async function show(token: number) {
    const tab = await deps.current();
    if (!tab?.id || !tab.url) return;
    const key = 'builtinResult:learn:' + tab.id;
    const draft = (await deps.session.get(key))[key] as Draft | undefined;
    if (!draft?.result?.automatic || !draft.result.ok || draft.url !== tab.url || Date.now() - draft.at >= 86400000)
      return;
    if (!(await deps.enabled(tab.url))) return;
    const current = await deps.current();
    if (token !== generation || current?.id !== tab.id || current.url !== tab.url || current.windowId !== tab.windowId)
      return;
    await deps.open(tab.windowId);
  }
  return () => schedule();
}
