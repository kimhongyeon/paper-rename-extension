import { expect, it, vi } from 'vitest';
import { createBrowserRenameApi } from './rename-api';
import { DEFAULT_SETTINGS } from '../../core/config/settings';
const m = vi.hoisted(() => ({
  get: vi.fn(),
  send: vi.fn(),
  state: vi.fn(),
  usageStatus: vi.fn(),
  unlock: vi.fn(),
  dispose: vi.fn(),
  read: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock('wxt/browser', () => ({ browser: { storage: { sync: { get: m.get } }, runtime: { sendMessage: m.send } } }));
vi.mock('./ai-api', () => ({ browserAiApi: m }));
vi.mock('../../core/net/crossref-fetch', () => ({ fetchCrossrefWork: m.fetch }));
vi.mock('../../core/pdf/browser-pdf', () => ({
  createBrowserPdfReader: async () => ({ read: m.read, dispose: m.dispose }),
}));
it('사용자 설정과 조회 실패 시 기본값으로 이름과 동의 상태를 결정한다', async () => {
  const api = createBrowserRenameApi();
  m.get.mockResolvedValue({ settings: { ...DEFAULT_SETTINGS, useCrossref: true, maxFilenameLength: 111 } });
  expect(await api.crossrefConsent()).toBe('granted');
  expect(await api.naming()).toMatchObject({ limits: { maxChars: 111 }, maxFilenameLength: 111 });
  m.get.mockRejectedValueOnce(new Error());
  expect(await api.crossrefConsent()).toBe('unknown');
});
it('보관소, 사용량과 실행 요청을 전달하며 실행 ID는 매번 다르다', async () => {
  const api = createBrowserRenameApi();
  await api.aiState();
  await api.unlock('test');
  await api.usageStatus();
  expect(m.state).toHaveBeenCalledOnce();
  expect(m.unlock).toHaveBeenCalledWith('test');
  expect(m.usageStatus).toHaveBeenCalledOnce();
  m.send.mockResolvedValue({ ok: false, reason: 'locked' });
  expect(await api.runTask('classify-topic', {})).toMatchObject({ reason: 'locked' });
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ task: 'classify-topic', runId: expect.any(String) }));
  expect(api.newRunId()).not.toBe(api.newRunId());
});
it('서지 확인 동의별로 분석기를 구분하고 같은 DOI 조회는 세션에서 공유한다', async () => {
  const session = await createBrowserRenameApi().session();
  const doi = '10.1111/test';
  m.read.mockResolvedValue({
    ok: true,
    pages: ['Paper title'],
    textStatus: 'text',
    doiCandidates: [{ doi, source: 'xmp', labelled: true }],
  });
  m.fetch.mockResolvedValue({ ok: true, payload: { message: { title: ['Paper title'] } } });
  const bytes = new Uint8Array([1]);
  expect(await session.resolve('unknown', bytes)).toMatchObject({ status: 'needs-crossref-consent' });
  expect(m.fetch).not.toHaveBeenCalled();
  for (let i = 0; i < 2; i++) expect(await session.resolve('granted', bytes)).toMatchObject({ source: 'crossref' });
  expect(m.fetch).toHaveBeenCalledOnce();
  session.dispose();
  expect(m.dispose).toHaveBeenCalledOnce();
});
