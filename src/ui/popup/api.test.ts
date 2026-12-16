import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { browserPopupApi as api } from './api';
import { viewerKey } from '../../core/download/viewer-pdf';
import { ONE_SHOT_RETRIES } from '../../core/ui/one-shot';
import { ALLOWED_SITES_KEY } from '../../core/sites/allowed-sites';
const m = vi.hoisted(() => ({
  send: vi.fn(),
  ask: vi.fn(),
  query: vi.fn(),
  execute: vi.fn(),
  get: vi.fn(),
  download: vi.fn(),
  create: vi.fn(),
  open: vi.fn(),
  session: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
  sync: vi.fn(),
  local: vi.fn(),
  contains: vi.fn(),
  load: vi.fn(),
  access: vi.fn(),
  state: vi.fn(),
  unlock: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage: m.send, getURL: (p: string) => 'chrome-extension://test' + p, openOptionsPage: m.open },
    tabs: { sendMessage: m.ask, get: m.get, query: m.query, create: m.create },
    scripting: { executeScript: m.execute },
    downloads: { download: m.download },
    permissions: { contains: m.contains },
    storage: {
      session: { get: m.session, set: m.set, remove: m.remove },
      sync: { get: m.sync },
      local: { get: m.local },
    },
  },
}));
vi.mock('../options/ai-api', () => ({ browserAiApi: { state: m.state, unlock: m.unlock } }));
vi.mock('../../core/library/folder-store', () => ({
  createFolderStore: () => ({ load: m.load }),
  folderAccess: m.access,
}));
const url = 'https://journal.example/paper',
  tab = { url, id: 3 },
  target = { pageUrl: url };
const failure = new Error('closed');
beforeEach(() => {
  vi.resetAllMocks();
  m.ask.mockResolvedValue(null);
  m.send.mockResolvedValue(null);
  m.execute.mockResolvedValue([]);
  m.sync.mockResolvedValue({});
  m.session.mockResolvedValue({});
  m.query.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it('저장된 수정값을 읽지 못하면 페이지 원본으로 조용히 대체하지 않는다', async () => {
  m.send.mockResolvedValueOnce({ success: false, reason: 'storage-unavailable' });
  expect(await api.paperInfo(tab)).toMatchObject({ readError: true, academic: false });
  expect(m.ask).not.toHaveBeenCalled();
});
it('활성 탭 정보와 설정 페이지 링크를 전달한다', async () => {
  m.query.mockResolvedValueOnce([{ ...tab, openerTabId: 7, title: 'ignored' }]).mockRejectedValueOnce(failure);
  expect(await api.activeTab()).toEqual({ ...tab, openerTabId: 7 });
  expect(await api.activeTab()).toEqual({});
  expect(await api.activeTab()).toEqual({});
  api.openOptions();
  api.openLibrary!();
  api.openSites!();
  expect(m.open).toHaveBeenCalledOnce();
  expect(m.create.mock.calls.map(([o]) => o.url)).toEqual([
    'chrome-extension://test/options.html#library',
    'chrome-extension://test/options.html#sites',
  ]);
});
it('캐시의 원본과 추정 출처를 유지하고 없으면 직접 입력으로 전환한다', async () => {
  expect(await api.paperInfo({})).toMatchObject({ academic: false, pageUrl: '' });
  const metadata = { titleMain: '제목', pageUrl: url };
  m.send
    .mockResolvedValueOnce({
      success: true,
      metadata,
      estimateProvider: 'builtin',
      sources: {},
      edits: { year: '2024' },
    })
    .mockResolvedValueOnce({ success: true });
  expect(await api.paperInfo(tab)).toMatchObject({
    original: metadata,
    estimateProvider: 'builtin',
    sources: {},
    edits: { year: '2024' },
  });
  expect(await api.paperInfo(tab)).toMatchObject({ original: { authors: [] } });
  for (const answer of [null, {}, { academic: true }, { academic: true, success: true }]) {
    m.ask.mockResolvedValueOnce(answer);
    expect((await api.paperInfo(tab)).academic).toBe(false);
  }
});
it('페이지에서 받은 제목은 보존하고 빈 칸에만 저장된 추정을 적용한다', async () => {
  const metadata = { titleMain: '원제', doi: '10.1111/doc', pageUrl: url };
  m.send
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ success: true, fields: { titleMain: '추정', year: '2025' }, provider: 'builtin' });
  m.ask.mockResolvedValueOnce({ academic: true, success: true, metadata });
  expect(await api.paperInfo(tab)).toMatchObject({
    original: { ...metadata, year: '2025' },
    estimateProvider: 'builtin',
  });
  m.ask.mockResolvedValue({ academic: true, success: true, metadata: { authors: [] } });
  m.send.mockResolvedValueOnce(null).mockResolvedValueOnce({ success: true, fields: { year: '2024' } });
  expect((await api.paperInfo(tab)).original.year).toBe('2024');
  m.send.mockResolvedValueOnce(null).mockRejectedValueOnce(failure);
  expect((await api.paperInfo(tab)).estimateProvider).toBeUndefined();
  expect((await api.paperInfo(tab)).academic).toBe(true);
});
it('페이지 응답이 없을 때 한 번 주입하고 정해진 횟수만 재시도한다', async () => {
  vi.useFakeTimers();
  m.ask.mockRejectedValue(failure);
  m.execute.mockRejectedValueOnce(failure);
  expect((await api.paperInfo(tab)).academic).toBe(false);
  m.ask.mockClear();
  const pending = api.paperInfo(tab);
  await vi.runAllTimersAsync();
  expect((await pending).academic).toBe(false);
  expect(m.ask).toHaveBeenCalledTimes(1 + ONE_SHOT_RETRIES);
  m.ask
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ academic: true, success: true, metadata: { year: '2023' } });
  const retry = api.paperInfo(tab);
  await vi.runAllTimersAsync();
  expect((await retry).academic).toBe(true);
});
it('PDF 뷰어 주소와 이름을 검증하고 다운로드가 실패하면 예약을 취소한다', async () => {
  for (const t of [{}, { id: 1 }, { id: 1, url: 'file:///tmp/a.pdf' }])
    expect(await api.saveViewerPdf(t, 'a.pdf')).toBe(false);
  m.execute.mockRejectedValueOnce(failure);
  expect(await api.saveViewerPdf(tab, 'a.pdf')).toBe(false);
  const viewer = { id: 1, url: url + '#page=3' };
  m.execute.mockResolvedValue([{ result: viewer.url }]);
  expect(await api.saveViewerPdf(viewer, 'a.txt')).toBe(false);
  expect(await api.saveViewerPdf(viewer, 'a.pdf')).toBe(true);
  const key = await viewerKey(url);
  expect(m.set).toHaveBeenCalledWith({ [key]: { filename: 'a.pdf', time: expect.any(Number) } });
  expect(m.download).toHaveBeenCalledWith({ url, conflictAction: 'uniquify', saveAs: false });
  m.download.mockRejectedValue(failure);
  m.remove.mockRejectedValue(failure);
  expect(await api.saveViewerPdf(viewer, 'a.pdf')).toBe(false);
  expect(m.remove).toHaveBeenCalledWith(key);
});
it('dCollection 원문에서 일치하는 서지만 연결하고 다른 출처의 뷰어를 찾지 않는다', async () => {
  const pageUrl = 'https://a.dcollection.net/srch/srchDetail/123';
  const viewer = { id: 5, url: 'https://a.dcollection.net/public_resource/pdf/123.pdf' };
  m.send.mockResolvedValue({ success: true, pageUrl });
  m.execute.mockResolvedValueOnce([{ result: viewer.url }]);
  expect((await api.paperInfo(viewer)).pdfViewer).toEqual(viewer);
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ viewerUrl: viewer.url }));
  expect((await api.paperInfo(tab)).pdfViewer).toBeUndefined();
  expect(m.query).not.toHaveBeenCalled();
  m.query.mockRejectedValueOnce(failure);
  expect((await api.paperInfo({ id: 1, url: pageUrl })).pdfViewer).toBeUndefined();
});
it('연결한 학위논문 상세에서 서지를 못 찾으면 현재 탭으로 돌아온다', async () => {
  const detail = {
    id: 1,
    url: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=A',
  };
  const viewer = { id: 2, openerTabId: 1, url: 'https://dcollection.uos.ac.kr/public_resource/pdf/123.pdf' };
  m.query.mockResolvedValue([viewer]);
  m.ask.mockResolvedValue({ thesisId: '123', detailUrl: detail.url });
  m.get.mockResolvedValue(detail);
  m.execute.mockResolvedValue([{ result: viewer.url }]);
  expect((await api.paperInfo(detail)).academic).toBe(false);
  expect((await api.paperInfo(viewer)).pageUrl).toBe(viewer.url);
  m.get.mockRejectedValueOnce(failure);
  expect((await api.paperInfo(viewer)).academic).toBe(false);
});

it('연결한 학위논문 상세의 수정값 조회가 실패하면 PDF 탭으로 대체하지 않고 오류를 전달한다', async () => {
  const detail = {
    id: 1,
    url: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=A',
  };
  const viewer = { id: 2, openerTabId: 1, url: 'https://dcollection.uos.ac.kr/public_resource/pdf/123.pdf' };
  m.get.mockResolvedValue(detail);
  m.ask.mockResolvedValue({ thesisId: '123', detailUrl: detail.url });
  m.execute.mockResolvedValue([{ result: viewer.url }]);
  m.send.mockResolvedValueOnce({ success: false, reason: 'storage-unavailable' });
  expect(await api.paperInfo(viewer)).toMatchObject({ readError: true, academic: false });
  expect(m.send).toHaveBeenCalledOnce();
});

it('외부 모델 연결과 권한을 구분해 잠금 안내 상태를 만든다', async () => {
  expect(await api.llmStatus()).toEqual({ available: false, reason: 'error' });
  m.send.mockRejectedValueOnce(failure);
  expect(await api.llmStatus()).toMatchObject({ reason: 'error' });
  m.send.mockResolvedValueOnce({ available: true, externalAvailable: true, preferExternal: true });
  expect(await api.llmStatus()).toMatchObject({ available: true, preferExternal: true });
  expect(m.state).not.toHaveBeenCalled();
  m.send.mockResolvedValue({ externalLocked: true, reason: 'locked' });
  const permission = { origin: 'https://api.openai.com', granted: false };
  m.state
    .mockResolvedValueOnce({ permission, config: { preferExternal: true } })
    .mockResolvedValueOnce({ permission: { ...permission, granted: true }, config: {} });
  expect(await api.llmStatus()).toMatchObject({
    externalLocked: true,
    reason: 'locked',
    missingOrigin: permission.origin,
    preferExternal: true,
  });
  expect(await api.llmStatus()).not.toHaveProperty('missingOrigin');
  m.unlock.mockResolvedValue({ ok: true });
  expect(await api.unlockVault('test')).toBe(true);
});
it('편집값과 추정값을 따로 저장하며 워커 실패를 성공으로 표시하지 않는다', async () => {
  const fields = { year: '2023' };
  m.send.mockResolvedValue({ success: true });
  expect(await api.saveEstimate(target, fields, 'external')).toBe(true);
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ target, fields, provider: 'external' }));
  expect(await api.saveEdits(target, fields)).toBe(true);
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ target, edits: fields }));
  m.send.mockResolvedValue(null);
  expect(await api.saveEdits(target, fields)).toBe(false);
  expect(await api.saveEstimate(target, fields)).toBe(false);
  m.send.mockRejectedValue(failure);
  expect(await api.saveEdits(target, fields)).toBe(false);
  expect(await api.saveEstimate(target, fields)).toBe(false);
});
it('등록 사이트와 사용자가 허용한 사이트에서만 학습 규칙을 읽는다', async () => {
  m.sync.mockRejectedValueOnce(failure);
  expect(await api.learnState({})).toEqual({ access: 'unsupported', learned: false, siteReadError: true });
  expect(await api.learnState({})).toEqual({ access: 'unsupported', learned: false });
  expect(m.send).not.toHaveBeenCalled();
  expect((await api.learnState(tab)).access).toBe('not-allowed');
  m.send.mockRejectedValueOnce(failure);
  expect(await api.learnState({ url: 'https://www.riss.kr/' })).toEqual({
    access: 'learnable',
    learned: false,
    readError: true,
  });
  m.sync.mockResolvedValue({ [ALLOWED_SITES_KEY]: [{ origin: 'https://journal.example', kind: 'site' }] });
  m.contains.mockRejectedValueOnce(failure).mockResolvedValue(true);
  expect((await api.learnState(tab)).access).toBe('not-allowed');
  m.send.mockResolvedValueOnce({ adapters: [{ host: 'journal.example' }] });
  expect(await api.learnState(tab)).toEqual({ access: 'learnable', learned: true });
  expect(await api.learnState(tab)).toEqual({ access: 'learnable', learned: false, readError: true });
});
it('학습 해제에 성공하면 대상 탭에 알린다', async () => {
  expect(await api.saveLearned({}, null)).toBe(false);
  expect(await api.saveLearned(tab, null)).toBe(false);
  m.send.mockRejectedValueOnce(failure).mockResolvedValue({ success: true });
  expect(await api.saveLearned(tab, null)).toBe(false);
  expect(await api.saveLearned({ url }, null)).toBe(true);
  expect(m.ask).not.toHaveBeenCalled();
  m.ask.mockRejectedValue(failure);
  expect(await api.saveLearned(tab, null)).toBe(true);
  expect(m.ask).toHaveBeenCalledOnce();
});
it('보고서 캐시는 같은 출처에만 사용하고 e-minwon의 현재 프레임을 우선한다', async () => {
  const report = { reportTitle: '경주 발굴조사 보고서', url };
  const cache = (item: unknown) => m.session.mockResolvedValue({ reportMetadata_3: item });
  expect(await api.reportInfo({})).toBeNull();
  expect(await api.reportInfo({ id: 3 })).toBeNull();
  cache(report);
  expect(await api.reportInfo(tab)).toEqual(report);
  expect(await api.reportInfo({ ...tab, url: url + '2' })).toEqual(report);
  expect(m.ask).not.toHaveBeenCalled();
  expect(await api.reportInfo({ ...tab, url: 'invalid' })).toBeNull();
  const current = { ...tab, url: 'https://www.e-minwon.go.kr/view' };
  expect(await api.reportInfo(current)).toBeNull();
  const previous = { ...report, url: current.url };
  cache(previous);
  m.ask.mockResolvedValueOnce(report).mockRejectedValueOnce(failure);
  expect(await api.reportInfo(current)).toEqual(report);
  expect(await api.reportInfo(current)).toEqual(previous);
  m.session.mockRejectedValueOnce(failure);
  expect(await api.reportInfo(tab)).toBeNull();
});
it('클립보드 접근 거부와 빈 입력을 처리한다', async () => {
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(failure);
  expect(await api.copyText('')).toBe(false);
  expect(await api.copyText('논문')).toBe(true);
  expect(await api.copyText('실패')).toBe(false);
  expect(write).toHaveBeenCalledTimes(2);
});
it('내보내기 링크를 누를 수 없는 경우에도 임시 주소를 해제한다', async () => {
  vi.useFakeTimers();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:export');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw failure;
    });
  expect(await api.saveTextFile('ref.bib', '')).toBe(false);
  expect(await api.saveTextFile('ref.bib', 'text')).toBe(true);
  expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('ref.bib');
  expect(await api.saveTextFile('ref.ris', 'text')).toBe(false);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10000);
  expect(revoke).toHaveBeenCalledTimes(2);
});
it('자동 보정 폴더가 있고 접근 권한을 잃은 경우만 알림을 표시한다', async () => {
  m.local.mockResolvedValueOnce({}).mockResolvedValue({ libraryAutoFix: { enabled: true } });
  expect(await api.autoFixAlert!()).toBeNull();
  expect(m.load).not.toHaveBeenCalled();
  expect(await api.autoFixAlert!()).toBeNull();
  m.load.mockResolvedValue({ handle: {} });
  m.access.mockResolvedValue('denied');
  expect(await api.autoFixAlert!()).toEqual({ skipped: 0 });
});
