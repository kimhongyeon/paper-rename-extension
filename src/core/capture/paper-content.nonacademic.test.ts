import { afterEach, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('일반 웹페이지는 논문 서지로 보고하지 않고 다운로드 수집도 하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://example.org/about');
  document.head.replaceChildren();
  const heading = document.createElement('h1');
  heading.textContent = '회사 소개와 서비스 안내';
  const link = document.createElement('a');
  link.href = 'https://example.org/document.pdf';
  link.textContent = '다운로드';
  document.body.replaceChildren(heading, link);
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => boolean;
  let listener: Listener | undefined;
  const sendMessage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startPaperContent();
  const reply = vi.fn();
  expect(listener!({ type: 'paper-rename-get-page-info' }, {}, reply)).toBe(true);
  expect(reply).toHaveBeenCalledWith({ success: true, academic: false, metadata: null });
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(5000);
  expect(sendMessage).not.toHaveBeenCalled();
});
