import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('학술검색 결과 행 밖의 PDF에는 다른 행의 서지를 적용하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://scholar.google.com/scholar?q=archaeology',
  );
  document.head.replaceChildren();
  const page = new DOMParser().parseFromString(
    `<div class="gs_r">
    <h3 class="gs_rt">이웃 논문의 제목</h3><div class="gs_a">김연구 - 고고학보, 2024</div>
  </div><a id="outside" href="https://example.org/outside.pdf">PDF 다운로드</a>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(page.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  document.querySelector('#outside')!.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: PAPER_MESSAGES.DOWNLOAD_CONTEXT }),
  );
});
