import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('구글 학술검색에서 클릭한 결과의 서지만 다운로드 맥락으로 보낸다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://scholar.google.com/scholar?q=archaeology',
  );
  const parsed = new DOMParser().parseFromString(
    `<html><body>
      <div class="gs_r"><h3 class="gs_rt"><a>첫 번째 논문</a></h3><div class="gs_a">김철수 - 고고학보, 2022</div><a href="https://example.org/first.pdf">PDF</a></div>
      <div class="gs_r"><h3 class="gs_rt"><a>백제 한성기 토기의 편년</a></h3><div class="gs_a">이영희 - 역사학보, 2023</div><a id="target" href="https://example.org/second.pdf">PDF</a></div>
    </body></html>`,
    'text/html',
  );
  document.head.replaceChildren();
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  const prior = sendMessage.mock.calls.map((call) => call[0] as { type: string });
  expect(prior.filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT)).toHaveLength(0);
  document.querySelector('#target')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const messages = sendMessage.mock.calls.map((call) => call[0] as { type: string; context?: unknown });
  expect(messages.filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT)).toEqual([
    expect.objectContaining({
      context: expect.objectContaining({
        downloadUrl: 'https://example.org/second.pdf',
        metadata: expect.objectContaining({ titleMain: '백제 한성기 토기의 편년' }),
      }),
    }),
  ]);
});
