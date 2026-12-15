import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('서지가 있는 프레임이 하나일 때만 읽고 여러 논문이면 임의로 고르지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://example.org/detail');
  document.head.replaceChildren();
  document.body.replaceChildren();
  const child = new DOMParser().parseFromString(
    '<meta name="citation_title" content="백제 토기 연구"><meta name="citation_author" content="김연구">' +
      '<meta name="citation_publication_date" content="2024"><meta name="citation_pdf_url" content="https://example.org/a.pdf">',
    'text/html',
  );
  const frame = document.createElement('iframe');
  Object.defineProperty(frame, 'contentDocument', { value: child });
  const frames = [frame];
  const query = document.querySelectorAll.bind(document);
  vi.spyOn(document, 'querySelectorAll').mockImplementation(((selector: string) =>
    selector === 'iframe' ? frames : query(selector)) as typeof document.querySelectorAll);
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => boolean;
  let listener!: Listener;
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startPaperContent();
  sendMessage.mockClear();
  const reply = vi.fn();
  listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, reply);
  expect(reply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      success: true,
      academic: true,
      metadata: expect.objectContaining({ titleMain: '백제 토기 연구', authors: ['김연구'] }),
    }),
  );
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ downloadUrl: 'https://example.org/a.pdf' }),
    }),
    expect.any(Function),
  );
  const second = document.createElement('iframe');
  Object.defineProperty(second, 'contentDocument', { value: child });
  frames.push(second);
  sendMessage.mockClear();
  listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: true, academic: false, metadata: null });
  expect(sendMessage).not.toHaveBeenCalled();
});
