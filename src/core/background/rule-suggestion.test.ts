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
    valid: vi.fn(async () => true),
    show: vi.fn(),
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
  expect(d.show).toHaveBeenCalledOnce();
});
it('허용하지 않은 주소, 기본 사이트, 도중에 이동한 탭은 제안하지 않는다', async () => {
  const d = setup();
  await d.suggest('https://other.example.org/page', 7);
  await d.suggest('https://www.kci.go.kr/paper', 7);
  expect(d.run).not.toHaveBeenCalled();
  d.valid.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await d.suggest(url, 7);
  expect(d.session.set).not.toHaveBeenCalled();
  expect(d.show).not.toHaveBeenCalled();
});
it('다운로드 후 재개하고 제안 표시를 요청한다', async () => {
  const d = setup();
  d.run.mockResolvedValueOnce({ ok: false, reason: 'needs-download' });
  await d.suggest(url, 7);
  expect(d.defer).toHaveBeenCalledWith({ kind: 'rule', url, tabId: 7, key: '' });
  await d.suggest(url, 7, true);
  expect(d.session.set).toHaveBeenCalledOnce();
  expect(d.show).toHaveBeenCalledOnce();
});

it('같은 탭과 주소의 자동 제안이 진행 중이면 중복 실행하지 않는다', async () => {
  const d = setup();
  const pending = Promise.withResolvers<boolean>();
  d.valid.mockReturnValueOnce(pending.promise);
  const first = d.suggest(url, 7);
  await d.suggest(url, 7);
  expect(d.valid).toHaveBeenCalledTimes(1);
  pending.resolve(true);
  await first;
  expect(d.run).toHaveBeenCalledOnce();
  expect(d.show).toHaveBeenCalledOnce();
});

it('재개한 작업이 여전히 모델 다운로드 중이면 대기 작업을 다시 만들지 않는다', async () => {
  const d = setup();
  d.run.mockResolvedValueOnce({ ok: false, reason: 'downloading' });
  await d.suggest(url, 7, true);
  expect(d.defer).not.toHaveBeenCalled();
  expect(d.session.set).not.toHaveBeenCalled();
  expect(d.show).not.toHaveBeenCalled();
});

it('기존 제안에 시간 정보가 없으면 새로 분석한다', async () => {
  const d = setup();
  d.data['builtinResult:learn:7'] = { url };
  await d.suggest(url, 7);
  expect(d.run).toHaveBeenCalledOnce();
  expect(d.session.set).toHaveBeenCalledOnce();
});

it('저장소 조회가 실패해도 진행 중 표시를 해제해 다음 시도를 허용한다', async () => {
  const d = setup();
  const get = d.session.get;
  d.session.get = vi.fn().mockRejectedValueOnce(new Error('storage')).mockImplementation(get);
  await expect(d.suggest(url, 7)).rejects.toThrow('storage');
  await d.suggest(url, 7);
  expect(d.run).toHaveBeenCalledOnce();
  expect(d.show).toHaveBeenCalledOnce();
});

it('모델이 다른 오류를 반환하면 대기 작업이나 규칙 제안을 만들지 않는다', async () => {
  const d = setup();
  d.run.mockResolvedValueOnce({ ok: false, reason: 'invalid-output' });
  await d.suggest(url, 7);
  expect(d.defer).not.toHaveBeenCalled();
  expect(d.session.set).not.toHaveBeenCalled();
  expect(d.show).not.toHaveBeenCalled();
});
