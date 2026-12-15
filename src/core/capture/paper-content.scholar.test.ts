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

it('학술검색 결과 제목이 없거나 결과 행 밖의 PDF는 인접 논문의 서지를 사용하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://scholar.google.com/scholar?q=archaeology',
  );
  const parsed = new DOMParser().parseFromString(
    `<html><body>
      <div class="gs_r"><h3 class="gs_rt"><a>이웃 논문의 제목</a></h3><div class="gs_a">김연구 - 고고학보, 2024</div></div>
      <div class="gs_r"><a id="untitled" href="https://example.org/untitled.pdf">PDF</a></div>
      <a id="outside" href="https://example.org/outside.pdf">PDF</a>
    </body></html>`,
    'text/html',
  );
  document.head.replaceChildren();
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  for (const id of ['untitled', 'outside']) {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.getElementById(id)!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    vi.advanceTimersByTime(500);
  }
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: PAPER_MESSAGES.DOWNLOAD_CONTEXT }),
  );
});
