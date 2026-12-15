import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('탐색 API 등록이 차단돼도 popstate로 새 논문의 정보를 수집한다', () => {
  vi.useFakeTimers();
  const browser = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
  const base = 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=';
  browser.setURL(base + 'first');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '첫 번째 논문';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('navigation', {
    addEventListener: () => {
      throw new Error('navigation blocked');
    },
  });
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  expect(() => startPaperContent()).not.toThrow();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  title.content = '두 번째 논문';
  browser.setURL(base + 'second');
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(300);
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({
        pageUrl: base + 'second',
        metadata: expect.objectContaining({ titleMain: '두 번째 논문' }),
      }),
    }),
    expect.any(Function),
  );
});
