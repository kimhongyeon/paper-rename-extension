import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('이벤트 리스너와 주기 확인을 쓸 수 없어도 탐색 API로 새 논문을 수집한다', () => {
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
  let navigate!: () => void;
  vi.stubGlobal('navigation', {
    addEventListener: (_name: string, callback: () => void) => {
      navigate = callback;
    },
  });
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  vi.stubGlobal('addEventListener', undefined);
  vi.stubGlobal('setInterval', undefined);
  expect(() => startPaperContent()).not.toThrow();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  title.content = '두 번째 논문';
  browser.setURL(base + 'second');
  navigate();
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
