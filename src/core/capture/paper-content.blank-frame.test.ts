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

it.each(['same-origin', 'blocked'] as const)('빈 프레임에서 부모 주소가 %s인 경우 안전한 출처를 사용한다', (access) => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('about:blank');
  const referrer = 'https://www.riss.kr/detail/from-referrer';
  const parentUrl = 'https://www.kci.go.kr/detail/from-parent';
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(referrer);
  vi.stubGlobal('parent', {
    get location() {
      if (access === 'blocked') throw new DOMException('cross-origin', 'SecurityError');
      return { href: parentUrl };
    },
  });
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 토기 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ pageUrl: access === 'blocked' ? referrer : parentUrl }),
    }),
    expect.any(Function),
  );
});

it('빈 프레임에서 부모 주소와 referrer가 모두 없으면 프레임 주소를 출처로 사용한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('about:blank');
  vi.spyOn(document, 'referrer', 'get').mockReturnValue('');
  vi.stubGlobal('parent', {
    get location() {
      throw new DOMException('cross-origin', 'SecurityError');
    },
  });
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 토기 연구';
  const author = document.createElement('meta');
  author.name = 'citation_author';
  author.content = '김연구';
  const year = document.createElement('meta');
  year.name = 'citation_publication_date';
  year.content = '2024';
  document.head.replaceChildren(title, author, year);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  expect(() => startPaperContent()).not.toThrow();
  vi.advanceTimersByTime(500);
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({
        pageUrl: 'about:blank',
        metadata: expect.objectContaining({ titleMain: '백제 토기 연구', authors: ['김연구'] }),
      }),
    }),
    expect.any(Function),
  );
});
