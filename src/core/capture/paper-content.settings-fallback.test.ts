import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('동기화 저장소를 사용할 수 없으면 기본 설정으로 논문 서지를 수집한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/detail/1');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 문화 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const get = vi.fn(() => {
    throw new Error('storage unavailable');
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } },
    storage: { sync: { get } },
  });
  expect(() => startPaperContent()).not.toThrow();
  vi.advanceTimersByTime(500);
  expect(get).toHaveBeenCalledOnce();
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ metadata: expect.objectContaining({ titleMain: '백제 문화 연구' }) }),
    }),
    expect.any(Function),
  );
});
