import { afterEach, expect, it, vi } from 'vitest';
import { LLM_PAGE_TEXT_MAX_CHARS } from '../messaging/messages';
import * as paperDocument from '../extract/paper-document';
import { blankMetadata } from '../extract/paper-metadata';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('팝업에 페이지 글 상한을 지키고 오래된 학습 개요는 거부한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/article');
  const heading = document.createElement('h1');
  heading.className = 'paper-title';
  heading.textContent = '백제 고고학 연구';
  const text = document.createElement('p');
  text.textContent = '가'.repeat(LLM_PAGE_TEXT_MAX_CHARS + 50);
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 고고학 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren(heading, text);
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => boolean;
  let listener: Listener | undefined;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      onMessage: {
        addListener(fn: Listener) {
          listener = fn;
        },
      },
      sendMessage(_message: unknown, callback?: (value?: unknown) => void) {
        callback?.();
      },
    },
  });
  startPaperContent();
  const ask = (message: unknown) => {
    const callback = vi.fn();
    const handled = listener!(message, {}, callback);
    return { handled, value: callback.mock.calls[0]?.[0] };
  };
  const page = ask({ type: 'paper-rename-get-page-text' });
  expect(page.handled).toBe(true);
  expect(page.value).toMatchObject({ success: true });
  expect((page.value as { text: string }).text).toHaveLength(LLM_PAGE_TEXT_MAX_CHARS);
  expect(ask({ type: 'paper-rename-get-page-info' }).value).toMatchObject({
    success: true,
    academic: true,
    metadata: { titleMain: '백제 고고학 연구' },
  });
  expect(ask({ type: 'paper-rename-get-page-outline', autoUrl: 'https://www.riss.kr/previous-article' }).value).toEqual(
    { success: false },
  );
  // 자동 규칙 생성 대상이 아닌 등록 사이트의 상세 페이지도 자동 요청은 거부한다.
  expect(ask({ type: 'paper-rename-get-page-outline', autoUrl: location.href }).value).toEqual({ success: false });
  expect(ask({ type: 'paper-rename-build-learned-adapter', outlineId: 0, picks: {} }).value).toEqual({
    success: false,
    reason: 'stale',
  });
  const outline = ask({ type: 'paper-rename-get-page-outline' }).value as { success: boolean; outlineId: number };
  expect(outline.success).toBe(true);
  expect(
    ask({ type: 'paper-rename-build-learned-adapter', outlineId: outline.outlineId, picks: { title: [9999] } }).value,
  ).toEqual({ success: false, reason: 'nothing-found' });
  expect(
    ask({ type: 'paper-rename-build-learned-adapter', outlineId: outline.outlineId + 1, picks: {} }).value,
  ).toEqual({ success: false, reason: 'stale' });
  expect(ask({ type: 'unrelated' }).handled).toBe(false);
  document.body.textContent = '  \n  ';
  expect(ask({ type: 'paper-rename-get-page-text' }).value).toMatchObject({ success: false });
  document.body.replaceChildren();
  expect(ask({ type: 'paper-rename-get-page-text' }).value).toEqual({ success: false, text: '' });
  document.body.remove();
  expect(ask({ type: 'paper-rename-get-page-text' }).value).toEqual({ success: false, text: '' });
  document.documentElement.append(document.createElement('body'));
});

it('서지 추출 중 오류가 나면 마지막 정상 결과를 유지한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/article');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 고고학 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => boolean;
  let listener: Listener | undefined;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      onMessage: {
        addListener(fn: Listener) {
          listener = fn;
        },
      },
      sendMessage(_message: unknown, callback?: (value?: unknown) => void) {
        callback?.();
      },
    },
  });
  startPaperContent();
  const partial = vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValueOnce({
    ...blankMetadata('RISS', location.href),
    doi: '10.1234/example',
  });
  const partialReply = vi.fn();
  listener!({ type: 'paper-rename-get-page-info' }, {}, partialReply);
  expect(partialReply).toHaveBeenCalledWith(
    expect.objectContaining({ metadata: expect.objectContaining({ titleMain: '백제 고고학 연구' }) }),
  );
  partial.mockRestore();
  const failure = vi.spyOn(paperDocument, 'extractPaperMetadata').mockImplementation(() => {
    throw new Error('invalid page');
  });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const callback = vi.fn();
  listener!({ type: 'paper-rename-get-page-info' }, {}, callback);
  expect(callback).toHaveBeenCalledWith(
    expect.objectContaining({
      success: true,
      metadata: expect.objectContaining({ titleMain: '백제 고고학 연구' }),
    }),
  );
  expect(warning).toHaveBeenCalledWith('[paper-rename] metadata extraction failed', expect.any(Error));
  const originalConsole = console;
  vi.stubGlobal('console', { ...originalConsole, warn: undefined });
  const withoutWarning = vi.fn();
  try {
    listener!({ type: 'paper-rename-get-page-info' }, {}, withoutWarning);
  } finally {
    vi.stubGlobal('console', originalConsole);
  }
  expect(withoutWarning).toHaveBeenCalledWith(
    expect.objectContaining({ success: true, metadata: expect.objectContaining({ titleMain: '백제 고고학 연구' }) }),
  );
  failure.mockRestore();
  warning.mockRestore();
});

it('첫 서지 추출부터 실패해도 팝업 요청에 빈 서지로 응답한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/article');
  document.head.replaceChildren();
  document.body.replaceChildren();
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => boolean;
  let listener!: Listener;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
      sendMessage(_message: unknown, callback?: () => void) {
        callback?.();
      },
    },
  });
  const failure = vi.spyOn(paperDocument, 'extractPaperMetadata').mockImplementation(() => {
    throw new Error('invalid page');
  });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    startPaperContent();
    const reply = vi.fn();
    expect(listener({ type: 'paper-rename-get-page-info' }, {}, reply)).toBe(true);
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, academic: true, metadata: expect.objectContaining({ titleMain: '' }) }),
    );
    expect(warning).toHaveBeenCalled();
  } finally {
    failure.mockRestore();
    warning.mockRestore();
  }
});
