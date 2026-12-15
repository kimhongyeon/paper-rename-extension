import { beforeEach, expect, it, vi } from 'vitest';
import { estimateBib, learnSite } from './page-tasks';
import { PAPER_MESSAGES } from '../messaging/messages';
const { ask, run } = vi.hoisted(() => ({ ask: vi.fn(), run: vi.fn() }));
vi.mock('wxt/browser', () => ({ browser: { tabs: { sendMessage: ask }, runtime: { sendMessage: run } } }));
const tab = { id: 2, url: 'https://journal.example/paper' };
const outline = { success: true, outline: '[0] h1 title', outlineId: 2 };
const page = { success: true, text: 'title' };
beforeEach(() => {
  vi.resetAllMocks();
});
it('보낼 글이나 개요가 없으면 모델을 호출하지 않는다', async () => {
  expect(await estimateBib({})).toMatchObject({ reason: 'no-text' });
  expect(await learnSite({})).toMatchObject({ reason: 'no-outline' });
  for (const read of [estimateBib, learnSite]) {
    ask.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(null).mockResolvedValueOnce({ success: true });
    for (let i = 0; i < 3; i++) expect(await read(tab)).toMatchObject({ ok: false });
  }
  expect(run).not.toHaveBeenCalled();
});
it.each(['chrome-builtin', 'openai'])('추정 필드와 공급자 출처를 변환한다 (%s)', async (provider) => {
  ask.mockResolvedValue(page);
  run.mockResolvedValue({ ok: true, provider, value: { title: 'title', authors: [] } });
  expect(await estimateBib(tab, 'builtin')).toEqual({
    ok: true,
    fields: { titleMain: 'title' },
    provider: provider === 'chrome-builtin' ? 'builtin' : 'external',
  });
  expect(run).toHaveBeenCalledWith({
    type: 'llm-run',
    task: 'extract-bib',
    prefer: 'builtin',
    input: { text: 'title', url: tab.url },
  });
});
it('공백과 모델 오류를 값으로 저장하지 않는다', async () => {
  ask.mockResolvedValue(page);
  run
    .mockResolvedValueOnce({ ok: true, value: { authors: [] } })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ok: false, reason: 'locked' })
    .mockRejectedValueOnce(new Error());
  for (const reason of ['invalid-output', 'error', 'locked', 'error'])
    expect(await estimateBib({ id: 2 })).toEqual({ ok: false, reason });
});
it('학습 실패 이유를 유지하며 모델이 없으면 규칙 생성을 건너뛴다', async () => {
  ask.mockResolvedValue(outline);
  run
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ok: false, reason: 'locked' })
    .mockRejectedValueOnce(new Error());
  for (const reason of ['error', 'locked', 'error']) expect(await learnSite({ id: 2 })).toEqual({ ok: false, reason });
  expect(ask).toHaveBeenCalledTimes(3);
});
it('최초 프레임과 개요 번호로 규칙을 생성하고 페이지가 바뀌면 폐기한다', async () => {
  run.mockResolvedValue({ ok: true, value: { title: 0, authors: [] } });
  const generated = { adapter: { host: 'journal.example' }, preview: { title: 'title' } };
  ask.mockResolvedValueOnce(outline).mockResolvedValueOnce({ success: true, ...generated });
  expect(await learnSite(tab)).toEqual({ ok: true, ...generated });
  expect(ask).toHaveBeenLastCalledWith(
    2,
    { type: PAPER_MESSAGES.BUILD_LEARNED_ADAPTER, outlineId: 2, picks: { title: [0] } },
    { frameId: 0 },
  );
  for (const [response, reason] of [
    [null, 'error'],
    [{ success: false }, 'nothing-found'],
    [{ success: false, reason: 'stale' }, 'stale'],
  ] as const) {
    ask.mockResolvedValueOnce(outline).mockResolvedValueOnce(response);
    expect(await learnSite(tab)).toEqual({ ok: false, reason });
  }
  ask.mockResolvedValueOnce(outline).mockRejectedValueOnce(new Error());
  expect(await learnSite(tab)).toEqual({ ok: false, reason: 'error' });
});
