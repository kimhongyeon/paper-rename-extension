import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([new Error('temporary messaging failure'), 'temporary messaging failure', undefined])(
  '일시적인 서지 메시지 전송 오류 %s 이후 다운로드를 누르면 다시 전송한다',
  (error) => {
    vi.useFakeTimers();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/detail/1');
    const title = document.createElement('meta');
    title.name = 'citation_title';
    title.content = '백제 문화 연구';
    document.head.replaceChildren(title);
    const link = document.createElement('a');
    link.href = 'https://www.riss.kr/paper.pdf';
    link.textContent = 'PDF 다운로드';
    document.body.replaceChildren(link);
    let failed = false;
    const sendMessage = vi.fn((message: { type: string }, callback?: () => void) => {
      if (message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT && !failed) {
        failed = true;
        throw error;
      }
      callback?.();
    });
    vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
    startPaperContent();
    vi.advanceTimersByTime(500);
    expect(failed).toBe(true);
    sendMessage.mockClear();
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
        context: expect.objectContaining({ metadata: expect.objectContaining({ titleMain: '백제 문화 연구' }) }),
      }),
      expect.any(Function),
    );
  },
);

it('메시지 응답에서 확장 컨텍스트가 무효화되면 이후 전송을 중단한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/detail/2');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '신라 문화 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      sendMessage,
      onMessage: { addListener() {} },
      get lastError() {
        throw new Error('Extension context invalidated');
      },
    },
  });
  expect(() => startPaperContent()).not.toThrow();
  expect(sendMessage).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(6000);
  expect(sendMessage).toHaveBeenCalledOnce();
});
