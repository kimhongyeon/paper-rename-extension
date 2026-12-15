import { afterEach, expect, it, vi } from 'vitest';
import { setAllowedSites } from '../sites/site-policy';
import { createRuleSuggestion } from './rule-suggestion';
const ask = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({ browser: { tabs: { sendMessage: ask } } }));
const url = 'https://journal.example.org/article/123';
function setup() {
  setAllowedSites([{ kind: 'site', origin: 'https://journal.example.org' }]);
  const data: Record<string, unknown> = {};
  const opts = {
    session: {
      get: async () => data,
      set: vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(data, items);
      }),
    },
    active: vi.fn(async () => true),
    valid: vi.fn(async () => true),
    open: vi.fn(async () => {}),
    defer: vi.fn(async () => {}),
    run: vi.fn().mockResolvedValue({ ok: true, provider: 'chrome-builtin', value: { title: 0, authors: [1] } }),
  };
  ask.mockImplementation(async (_id, msg) =>
    msg.picks
      ? { success: true, adapter: {}, preview: { title: '제목', author: '홍길동' } }
      : { success: true, outline: '[0] 제목\n[1] 홍길동', outlineId: 1 },
  );
  return { ...opts, data, suggest: createRuleSuggestion(opts) };
}
afterEach(() => {
  setAllowedSites([]);
  vi.resetAllMocks();
});
it('내장 모델만 지정하고 미리보기만 세션에 남긴 뒤 활성 탭에 팝업을 연다', async () => {
  const d = setup();
  await d.suggest(url, 7);
  await d.suggest(url, 7);
  expect(d.run).toHaveBeenCalledTimes(1);
  expect(d.run).toHaveBeenCalledWith(expect.objectContaining({ prefer: 'builtin', task: 'learn-adapter' }));
  expect(d.data['builtinResult:learn:7']).toMatchObject({
    url,
    result: { automatic: true, preview: { author: '홍길동' } },
  });
  expect(d.open).toHaveBeenCalledOnce();
});
it('허용하지 않은 주소, 기본 사이트, 도중에 이동한 탭은 제안하지 않는다', async () => {
  const d = setup();
  await d.suggest('https://other.example.org/page', 7);
  await d.suggest('https://www.kci.go.kr/paper', 7);
  expect(d.run).not.toHaveBeenCalled();
  d.valid.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await d.suggest(url, 7);
  expect(d.session.set).not.toHaveBeenCalled();
  expect(d.open).not.toHaveBeenCalled();
});
it('다운로드 후 재개하고 비활성 탭이면 다음 팝업까지 기다린다', async () => {
  const d = setup();
  d.run.mockResolvedValueOnce({ ok: false, reason: 'needs-download' });
  await d.suggest(url, 7);
  expect(d.defer).toHaveBeenCalledWith({ kind: 'rule', url, tabId: 7, key: '' });
  d.active.mockResolvedValue(false);
  await d.suggest(url, 7, true);
  expect(d.session.set).toHaveBeenCalledOnce();
  expect(d.open).not.toHaveBeenCalled();
});
