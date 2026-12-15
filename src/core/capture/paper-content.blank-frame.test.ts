import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('주소가 없는 프레임은 referrer를 출처로 삼아 논문 정보를 전달한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('about:blank');
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(
    'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
  );
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 토기 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startPaperContent();
  const reply = vi.fn();
  listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, reply);
  expect(reply).toHaveBeenCalledWith(
    expect.objectContaining({ academic: true, metadata: expect.objectContaining({ titleMain: '백제 토기 연구' }) }),
  );
  vi.advanceTimersByTime(500);
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1' }),
    }),
    expect.any(Function),
  );
});
