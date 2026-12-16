import { expect, it, vi } from 'vitest';
import { browserPopupApi } from './api';

const { sendMessage, query, executeScript, get, ask } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  get: vi.fn(),
  ask: vi.fn(),
  query: vi.fn(),
  executeScript: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: { runtime: { sendMessage }, tabs: { query, get, sendMessage: ask }, scripting: { executeScript } },
}));

it('dCollection 상세 탭 자체는 HTML이어도 별도 창에서 같은 자료의 PDF를 찾는다', async () => {
  const pageUrl = 'https://scholar.dcollection.net/srch/srchDetail/000001?searchWhere1=all';
  const url = 'https://scholar.dcollection.net/public_resource/pdf/000001_20261214.pdf';
  sendMessage.mockResolvedValue({
    success: true,
    pageUrl,
    original: { titleMain: '논문' },
  });
  query.mockResolvedValue([
    { id: 2, url: url.replace('000001_', '000002_') },
    { id: 3, url },
  ]);
  executeScript
    .mockResolvedValueOnce([{ frameId: 0, result: null }])
    .mockResolvedValueOnce([{ frameId: 0, result: url }]);
  const info = await browserPopupApi.paperInfo({ id: 1, url: pageUrl });
  expect(info.pdfViewer).toEqual({ id: 3, url });
  expect(executeScript).toHaveBeenLastCalledWith(expect.objectContaining({ target: { tabId: 3 } }));
});

const thesis = {
  id: 12,
  url: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc',
};
const pdf = {
  id: 13,
  openerTabId: 12,
  url: 'https://dcollection.uos.ac.kr/public_resource/pdf/000000033819_20261214144314.pdf',
};

function linkThesis() {
  get.mockResolvedValue(thesis);
  query.mockResolvedValue([pdf]);
  ask.mockResolvedValue({ thesisId: '000000033819', detailUrl: thesis.url });
  sendMessage.mockResolvedValue({ success: true, pageUrl: thesis.url, original: { titleMain: '학위논문' } });
  executeScript.mockResolvedValue([{ frameId: 0, result: pdf.url }]);
}

it('RISS 목록에서 확인된 원문 창만 PDF 저장 대상으로 제공한다', async () => {
  const listUrl = 'https://www.riss.kr/search/Search.do?query=test';
  sendMessage.mockResolvedValue({
    success: true,
    pageUrl: listUrl,
    original: { titleMain: '학위논문' },
    rissListThesis: true,
    rissViewerTabId: pdf.id,
    rissViewerUrl: pdf.url,
  });
  get.mockResolvedValue(pdf);
  executeScript.mockResolvedValue([{ result: pdf.url }]);
  expect((await browserPopupApi.paperInfo({ id: 1, url: listUrl })).pdfViewer).toEqual({ id: pdf.id, url: pdf.url });
  get.mockRejectedValueOnce(new Error('Tab closed'));
  const closed = await browserPopupApi.paperInfo({ id: 1, url: listUrl });
  expect(closed.rissListThesis).toBe(true);
  expect(closed.original.titleMain).toBe('학위논문');
  expect(closed.pdfViewer).toBeUndefined();
  get.mockResolvedValue({ ...pdf, url: pdf.url.replace('33819', '33818') });
  expect((await browserPopupApi.paperInfo({ id: 1, url: listUrl })).pdfViewer).toBeUndefined();
});

it.each([thesis, pdf])('RISS와 대학 PDF 양쪽에서 같은 원문을 연결한다 ($id)', async (tab) => {
  linkThesis();
  const info = await browserPopupApi.paperInfo(tab);
  expect(info.pdfViewer).toEqual({ id: pdf.id, url: pdf.url });
  expect(info.original.titleMain).toBe('학위논문');
  expect(info.pageUrl).toBe(thesis.url);
});

it('RISS 상세에서 dcollection.net 원문도 같은 UCI와 열린 탭인지 확인한다', async () => {
  linkThesis();
  const hanyang = { ...pdf, url: 'https://hanyang.dcollection.net/public_resource/pdf/000000033819_20261216.pdf' };
  query.mockResolvedValue([hanyang]);
  executeScript.mockResolvedValue([{ frameId: 0, result: hanyang.url }]);
  expect((await browserPopupApi.paperInfo(thesis)).pdfViewer).toEqual({ id: hanyang.id, url: hanyang.url });
  expect(query).toHaveBeenCalledWith({
    url: ['https://*.ac.kr/public_resource/pdf/*', 'https://*.dcollection.net/public_resource/pdf/*'],
  });
});

it.each([
  [{ ...pdf, openerTabId: 99 }],
  [{ ...pdf, url: pdf.url.replace('33819', '33818') }],
  [{ ...pdf, url: pdf.url.replace('uos.ac.kr', 'uos.ac.kr.example.org') }],
  [pdf, { ...pdf, id: 14 }],
])('연 탭·자료 번호·도메인이 다르거나 원문이 모호하면 연결하지 않는다 (%#)', async (...tabs) => {
  linkThesis();
  query.mockResolvedValue(tabs);
  expect((await browserPopupApi.paperInfo(thesis)).pdfViewer).toBeUndefined();
});

it('RISS 탭의 상세 주소가 변경되면 이전 서지에 원문을 연결하지 않는다', async () => {
  linkThesis();
  ask.mockResolvedValue({ thesisId: '000000033819', detailUrl: thesis.url + '2' });
  expect((await browserPopupApi.paperInfo(thesis)).pdfViewer).toBeUndefined();
});
