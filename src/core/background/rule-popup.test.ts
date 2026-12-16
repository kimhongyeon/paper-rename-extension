import { afterEach, expect, it, vi } from 'vitest';
import { createRulePopup } from './rule-popup';

const tab = { id: 3, url: 'https://journal.example.org/article', windowId: 5 };
function setup() {
  vi.useFakeTimers();
  const draft = { at: Date.now(), url: tab.url, result: { ok: true, automatic: true } };
  const session: Record<string, unknown> = { 'builtinResult:learn:3': draft };
  const current = vi.fn<() => Promise<typeof tab | undefined>>().mockResolvedValue(tab);
  const enabled = vi.fn(async () => true);
  const open = vi.fn(async (_id: number) => {});
  const show = createRulePopup({ current, enabled, open, session: { get: async (key) => ({ [key]: session[key] }) } });
  return { current, enabled, open, show, draft, session };
}
afterEach(() => vi.useRealTimers());

it('비활성 창과 다른 탭은 건드리지 않고 복귀 이벤트가 겹쳐도 원래 창에서 한 번 연다', async () => {
  const d = setup();
  d.current.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ...tab, id: 4 });
  d.show();
  await vi.runAllTimersAsync();
  d.show();
  await vi.runAllTimersAsync();
  expect(d.open).not.toHaveBeenCalled();
  d.show();
  d.show();
  await vi.runAllTimersAsync();
  expect(d.open).toHaveBeenCalledExactlyOnceWith(5);
  delete d.session['builtinResult:learn:3'];
  d.show();
  await vi.runAllTimersAsync();
  expect(d.open).toHaveBeenCalledOnce();
});
it('창 활성화 직후 Chrome이 거절하면 한 번만 재시도한다', async () => {
  const d = setup();
  d.open.mockRejectedValue(new Error('Could not find an active browser window.'));
  d.show();
  await vi.runAllTimersAsync();
  expect(d.open).toHaveBeenCalledTimes(2);
});
it('검사 중 탭 이동, 허용 해제, 수동 요청, 만료된 제안은 열지 않는다', async () => {
  const d = setup();
  d.current.mockResolvedValueOnce(tab).mockResolvedValueOnce({ ...tab, url: tab.url + '/other' });
  d.show();
  await vi.runAllTimersAsync();
  d.enabled.mockResolvedValueOnce(false);
  d.show();
  await vi.runAllTimersAsync();
  d.draft.result.automatic = false;
  d.show();
  await vi.runAllTimersAsync();
  d.draft.result.automatic = true;
  d.draft.at -= 86400000;
  d.show();
  await vi.runAllTimersAsync();
  expect(d.open).not.toHaveBeenCalled();
});
