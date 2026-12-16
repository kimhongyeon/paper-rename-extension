import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import * as paperDocument from '../extract/paper-document';
import { blankMetadata } from '../extract/paper-metadata';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('페이지 서지에 출처가 빠져도 다른 목록 항목의 제목을 함부로 합치지 않는다', () => {
  vi.useFakeTimers();
  const url = 'https://www.riss.kr/search/Search.do?query=archaeology';
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  document.head.replaceChildren();
  const page = new DOMParser().parseFromString(
    `<div class="item">
    <p>백제 토기의 제작 기법 연구</p><p>김연구 | 고고학보 | 2024</p>
    <a id="pdf" href="https://www.riss.kr/download/paper.pdf">PDF 다운로드</a>
  </div>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(page.body.childNodes, (node) => document.importNode(node, true)));
  Object.defineProperty(document.querySelector('.item')!, 'innerText', {
    configurable: true,
    value: '백제 토기의 제작 기법 연구\n김연구 | 고고학보 | 2024\nPDF 다운로드',
  });
  vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
    ...blankMetadata('', url),
    source: '',
    year: '2024',
  });
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  document.querySelector('#pdf')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({
        source: '',
        metadata: expect.objectContaining({ source: '', titleMain: '', year: '2024' }),
      }),
    }),
  );
});
