import { expect, it, vi } from 'vitest';
import { browserPopupApi } from '../../../src/ui/popup/api';

const { sendMessage, query, executeScript } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  query: vi.fn(),
  executeScript: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: { runtime: { sendMessage }, tabs: { query }, scripting: { executeScript } },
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
