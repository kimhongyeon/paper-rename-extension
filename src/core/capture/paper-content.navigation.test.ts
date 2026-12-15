import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('새로고침 없이 상세 주소가 바뀌면 새 논문의 서지를 다시 수집한다', () => {
  vi.useFakeTimers();
  const browser = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
  const base = 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=';
  browser.setURL(base + 'first');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '첫 번째 논문';
  const author = document.createElement('meta');
  author.name = 'citation_author';
  author.content = '홍길동';
  document.head.replaceChildren(title, author);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  const contexts = () =>
    sendMessage.mock.calls
      .map((call) => call[0] as { type: string; context?: unknown })
      .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  expect(contexts()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'first',
        metadata: expect.objectContaining({ titleMain: '첫 번째 논문' }),
      }),
    }),
  );
  sendMessage.mockClear();
  title.content = '두 번째 논문';
  author.content = '김영희';
  browser.setURL(base + 'second');
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(300);
  expect(contexts()).toEqual([
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'second',
        metadata: expect.objectContaining({ titleMain: '두 번째 논문', authors: ['김영희'] }),
      }),
    }),
  ]);
});
