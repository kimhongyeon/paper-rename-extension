import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('원문 뷰어에서 부모 문서 접근이 막히면 안전하게 넘기고 접근 가능하면 논문 서지를 읽는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/pdfView');
  document.head.replaceChildren();
  document.body.replaceChildren();
  let parent: Document | null = new DOMParser().parseFromString(
    '<meta name="citation_title" content="백제 토기 연구"><meta name="citation_author" content="김연구">',
    'text/html',
  );
  let inaccessible = true;
  const opener = {
    closed: false,
    get document() {
      if (inaccessible) throw new DOMException('cross-origin', 'SecurityError');
      return parent;
    },
    location: { href: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1' },
  };
  const original = Object.getOwnPropertyDescriptor(window, 'opener');
  Object.defineProperty(window, 'opener', { configurable: true, value: opener });
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => boolean;
  let listener!: Listener;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
      sendMessage: (_message: unknown, callback?: () => void) => callback?.(),
    },
  });
  try {
    startPaperContent();
    const respond = vi.fn();
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({
        success: true,
        metadata: expect.not.objectContaining({ titleMain: '백제 토기 연구' }),
      }),
    );
    inaccessible = false;
    opener.closed = true;
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadata: expect.not.objectContaining({ titleMain: '백제 토기 연구' }) }),
    );
    opener.closed = false;
    const paper = parent;
    parent = null;
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadata: expect.not.objectContaining({ titleMain: '백제 토기 연구' }) }),
    );
    parent = new DOMParser().parseFromString('<h1>일반 페이지</h1>', 'text/html');
    opener.location.href = 'https://example.org/unrelated';
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadata: expect.not.objectContaining({ titleMain: '일반 페이지' }) }),
    );
    // 논문 사이트라도 제목이 없는 부모 자료는 뷰어의 서지로 채택하지 않는다.
    parent = new DOMParser().parseFromString('<meta name="citation_author" content="다른 저자">', 'text/html');
    opener.location.href = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadata: expect.not.objectContaining({ authors: ['다른 저자'] }) }),
    );
    parent = paper;
    opener.location.href = 'https://www.khs.go.kr/report/detail';
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadata: expect.not.objectContaining({ titleMain: '백제 토기 연구' }) }),
    );
    opener.location.href = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
    listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, respond);
    expect(respond).toHaveBeenLastCalledWith(
      expect.objectContaining({
        success: true,
        metadata: expect.objectContaining({ titleMain: '백제 토기 연구', authors: ['김연구'] }),
      }),
    );
  } finally {
    if (original) Object.defineProperty(window, 'opener', original);
    else Reflect.deleteProperty(window, 'opener');
  }
});
