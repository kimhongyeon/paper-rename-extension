import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import * as paperDocument from '../extract/paper-document';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('다운로드 요소를 읽는 도중 보고서 주소로 바뀌면 보고서 서지를 논문으로 추출하지 않는다', () => {
  vi.useFakeTimers();
  const browser = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
  const paperUrl = 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1';
  const reportUrl = 'https://www.e-minwon.go.kr/report/view';
  browser.setURL(paperUrl);
  document.head.replaceChildren();
  const link = document.createElement('a');
  link.href = 'https://www.kci.go.kr/paper.pdf';
  link.textContent = 'PDF 다운로드';
  document.body.replaceChildren(link);
  const extract = vi.spyOn(paperDocument, 'extractPaperMetadata');
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  Object.defineProperty(link, 'closest', {
    configurable: true,
    value: (selector: string) => {
      if (selector.startsWith('a, button')) return link;
      browser.setURL(reportUrl);
      return null;
    },
  });
  const click = () => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  extract.mockClear();
  sendMessage.mockClear();
  click();
  expect(extract).not.toHaveBeenCalled();
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: PAPER_MESSAGES.DOWNLOAD_CONTEXT }),
  );

  window.dispatchEvent(new Event('popstate'));
  browser.setURL(paperUrl);
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '확인된 논문 제목';
  document.head.replaceChildren(title);
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(301);
  extract.mockClear();
  sendMessage.mockClear();
  click();
  expect(extract).not.toHaveBeenCalled();
  expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ pageUrl: reportUrl, metadata: expect.objectContaining({ titleMain: '확인된 논문 제목' }) }),
    }),
  );
});
