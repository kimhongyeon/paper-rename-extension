import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('일시적인 서지 메시지 전송 오류 이후 다운로드를 누르면 다시 전송한다', () => {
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
      throw new Error('temporary messaging failure');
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
});
