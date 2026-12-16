import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('학술검색 결과에 제목이 없으면 인접 논문의 서지를 사용하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://scholar.google.com/scholar?q=archaeology',
  );
  const parsed = new DOMParser().parseFromString(
    `<html><body>
      <div class="gs_r"><h3 class="gs_rt"><a>이웃 논문의 제목</a></h3><div class="gs_a">김연구 - 고고학보, 2024</div></div>
      <div class="gs_r"><a id="untitled" href="https://example.org/untitled.pdf">PDF</a></div>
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
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  document.getElementById('untitled')!.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  vi.advanceTimersByTime(500);
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: PAPER_MESSAGES.DOWNLOAD_CONTEXT }),
  );
});
