import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('RISS 검색 결과의 원문 다운로드는 상세 페이지의 서지로 보완한다', async () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.riss.kr/search/Search.do?query=archaeology',
  );
  document.head.replaceChildren();
  const parsed = new DOMParser().parseFromString(
    `<div class="item"><a href="/search/detail/DetailView.do?control_no=A1">백제 문화의 연구</a>
     <span>김연구, 백제학보 2022 한국 고고학 연구 논문 자료입니다</span>
     <a id="download" href="/download/paper.pdf">원문 다운로드</a></div>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const fetch = vi.fn(async () =>
    new Response(
      '<html><head><meta name="citation_title" content="백제 문화의 연구"><meta name="citation_author" content="김연구"><meta name="citation_publication_date" content="2022"></head></html>',
      { headers: { 'content-type': 'text/html' } },
    ),
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  document.querySelector('#download')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  const messages = sendMessage.mock.calls.map((call) => call[0] as { type: string; context?: unknown });
  expect(messages.filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT)).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        metadata: expect.objectContaining({ titleMain: '백제 문화의 연구', authors: ['김연구'], year: '2022' }),
      }),
    }),
  );
});
