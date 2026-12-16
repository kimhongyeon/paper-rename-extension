// 5.5: 콘텐츠 스크립트는 자기 호스트의 학습한 어댑터를 백그라운드에서 받아 쓴다. 허용 사이트는 서지 근거가 있어야
// 논문 페이지로 보는데(2.10), 학습한 어댑터가 쓸 만한 제목을 읽으면 그것을 근거로 본다.
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';
import { setAllowedSites } from '../sites/site-policy';
import { setPageUserAdapter } from '../sites/user-adapter-store';
import type { Loose } from '../../../tests/helpers/worker';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setPageUserAdapter('', null);
});

const HOST = 'journal.hanbit.example.org';
const URL_B = `https://${HOST}/article/view?id=90551`;
const LEARNED = {
  fields: {
    title: [{ selector: 'h2.paper-heading' }],
    author: [{ selector: 'ul.writer-list span.writer-name', all: true }],
  },
  labels: { 간행물: 'containerTitle' },
};

let listener: ((message: Loose, sender: Loose, sendResponse: (value: Loose) => void) => unknown) | null = null;

function run(
  adapter: unknown,
  html = fs.readFileSync('tests/fixtures/learn/journal-b.html', 'utf8'),
  failAutoRule = false,
): Loose[] {
  setAllowedSites([{ origin: `https://${HOST}`, kind: 'site' }]);
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(URL_B);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.head.replaceChildren(...[...parsed.head.childNodes].map((node) => document.importNode(node, true)));
  document.body.replaceChildren(...[...parsed.body.childNodes].map((node) => document.importNode(node, true)));
  const messages: Loose[] = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext',
      sendMessage(message: Loose, cb?: (response?: unknown) => void) {
        messages.push(message);
        if (message.type === 'llm-auto-rule' && failAutoRule) throw new Error('temporary messaging failure');
        if (message.type === 'paper-rename-get-user-adapter')
          setTimeout(
            () => cb?.({ success: true, host: HOST, adapter: typeof adapter === 'function' ? adapter() : adapter }),
            10,
          );
        else cb?.();
      },
      onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
    },
  });
  if (!vi.isFakeTimers()) vi.useFakeTimers();
  startPaperContent();
  vi.advanceTimersByTime(5000);
  return messages;
}

describe('콘텐츠 스크립트의 학습한 어댑터(5.5)', () => {
  it('자동 규칙 제안 뒤 저장된 규칙이 적용돼도 페이지 감시는 한 번만 설치한다', () => {
    vi.useFakeTimers();
    const interval = vi.spyOn(globalThis, 'setInterval');
    try {
      let adapter: unknown = null;
      const messages = run(() => adapter);
      expect(messages.filter((message) => message.type === 'llm-auto-rule')).toHaveLength(1);
      expect(interval).toHaveBeenCalledTimes(1);
      adapter = LEARNED;
      listener?.({ type: 'paper-rename-user-adapter-changed' }, {}, vi.fn());
      vi.advanceTimersByTime(20);
      expect(
        messages.filter((message) => message.type === 'paper-rename-download-context').at(-1)?.context.metadata,
      ).toMatchObject({ titleMain: '고려 시대 사찰 기와의 편년 연구', authors: ['박지훈'] });
      expect(interval).toHaveBeenCalledTimes(1);
    } finally {
      interval.mockRestore();
    }
  });
  it('받은 어댑터로 읽은 서지를 담는다', () => {
    const messages = run(LEARNED);
    expect(messages[0]).toEqual({ type: 'paper-rename-get-user-adapter' });
    const contexts = messages.filter((m) => m.type === 'paper-rename-download-context');
    expect(contexts.length).toBeGreaterThan(0);
    expect(contexts.at(-1)?.context.metadata).toMatchObject({
      titleMain: '고려 시대 사찰 기와의 편년 연구',
      authors: ['박지훈'],
      journalName: '한빛사학',
    });
  });

  it('추출 규칙이 변경되면 다시 받아 현재 페이지 정보를 새로 보낸다', () => {
    const messages = run(LEARNED);
    const count = (type: string) => messages.filter((message) => message.type === type).length;
    const previousContexts = count('paper-rename-download-context');
    expect(listener?.({ type: 'paper-rename-user-adapter-changed' }, {}, vi.fn())).toBe(false);
    vi.advanceTimersByTime(20);
    expect(count('paper-rename-get-user-adapter')).toBe(2);
    expect(count('paper-rename-download-context')).toBe(previousContexts + 1);
    expect(
      messages.filter((message) => message.type === 'paper-rename-download-context').at(-1)?.context.metadata,
    ).toMatchObject({ titleMain: '고려 시대 사찰 기와의 편년 연구', authors: ['박지훈'] });
  });

  it('어댑터가 없으면 허용 사이트의 근거 없는 페이지는 담지 않는다(2.10 그대로)', () => {
    const messages = run(null);
    expect(messages.filter((m) => m.type === 'paper-rename-download-context')).toEqual([]);
  });

  it('제목 규칙 없이 저자 규칙만 있는 사이트는 논문으로 판정하지 않는다', () => {
    const messages = run({ fields: { author: [{ selector: 'ul.writer-list span.writer-name', all: true }] } });
    expect(messages.filter((message) => message.type === 'paper-rename-download-context')).toEqual([]);
  });

  it('팝업이 개요를 받고 고른 번호로 어댑터를 만든다(옛 개요 번호는 받지 않는다)', () => {
    run(null);
    const ask = (message: Loose) => {
      let response: Loose;
      listener?.(message, {}, (value) => (response = value));
      return response;
    };
    const outline = ask({ type: 'paper-rename-get-page-outline' });
    expect(outline).toMatchObject({ success: true, outlineId: 1 });
    const lines: string[] = outline.outline.split('\n');
    const index = lines.findIndex((line) => line.includes('고려 시대 사찰 기와의 편년 연구'));
    expect(ask({ type: 'paper-rename-build-learned-adapter', outlineId: 1, picks: { title: [index] } })).toEqual({
      success: true,
      adapter: { fields: { title: [{ selector: 'h2.paper-heading' }] } },
      preview: { title: '고려 시대 사찰 기와의 편년 연구' },
    });
    ask({ type: 'paper-rename-get-page-outline' });
    expect(ask({ type: 'paper-rename-build-learned-adapter', outlineId: 1, picks: { title: [index] } })).toEqual({
      success: false,
      reason: 'stale',
    });
  });

  it('학습한 규칙을 논문 근거로 칠 때는 좁게: 표지 없는 제목 규칙, 제목만 읽히는 페이지는 논문이 아니다(2.10)', () => {
    const contexts = (messages: Loose[]) => messages.filter((m) => m.type === 'paper-rename-download-context');
    const about =
      '<html><head><title>한빛학회</title></head><body><main><h1>학회 소개와 연혁 안내</h1><p>본 학회는 …</p></main></body></html>';
    // 표지 없는 태그 줄(학회 소개 페이지의 h1에도 맞는다)
    expect(
      contexts(run({ fields: { title: [{ selector: 'main h1' }], author: [{ selector: 'main p' }] } }, about)),
    ).toEqual([]);
    // 표지 있는 제목 규칙이어도 제목 말고는 아무것도 읽히지 않는 페이지
    const titled = about.replace('<h1>', '<h1 class="paper-heading">');
    expect(
      contexts(
        run(
          {
            fields: {
              title: [{ selector: 'h1.paper-heading' }],
              author: [{ selector: 'span.writer-name', all: true }],
            },
          },
          titled,
        ),
      ),
    ).toEqual([]);
  });
});

it('제목·저자·연도·학술지가 있어도 학습한 규칙으로 빈 권·쪽을 채운다', () => {
  const messages = run(
    { fields: { volume: [{ selector: '.volume' }], page: [{ selector: '.pages' }], title: [{ selector: '.wrong' }] } },
    `<html><head><meta name="citation_title" content="기본 서지의 논문 제목">
    <meta name="citation_author" content="김민수"><meta name="citation_publication_date" content="2025">
    <meta name="citation_journal_title" content="한빛사학"></head><body>
    <span class="volume">12</span><span class="pages">55-78</span><h2 class="wrong">다른 논문의 제목</h2></body></html>`,
  );
  expect(messages.filter((m) => m.type === 'paper-rename-get-user-adapter')).toHaveLength(1);
  const contexts = messages.filter((m) => m.type === 'paper-rename-download-context');
  expect(contexts.at(-1)?.context.metadata).toMatchObject({
    titleMain: '기본 서지의 논문 제목',
    volume: '12',
    pageFirst: '55',
    pageLast: '78',
  });
});

it('허용 사이트에서 제목과 저자를 이미 읽었다면 다른 식별 정보가 없어도 규칙을 제안하지 않는다', () => {
  const html = `<html><head><meta name="citation_title" content="백제 토기의 편년 연구">
    <meta name="citation_author" content="김연구"></head><body>
    <h1>백제 토기의 편년 연구</h1><p>저자 김연구 · 논문 초록과 키워드</p></body></html>`;
  const messages = run(null, html);
  expect(messages.some((message) => message.type === 'llm-auto-rule')).toBe(false);
});

it('허용 사이트에서 표준 서지가 없으면 한 번 제안하고 제목만 찾은 규칙은 거른다', () => {
  const messages = run(null);
  expect(messages.filter((m) => m.type === 'llm-auto-rule')).toEqual([{ type: 'llm-auto-rule' }]);
  const ask = (message: Loose) => {
    let response: Loose;
    listener?.({ ...message, autoUrl: URL_B }, {}, (v) => (response = v));
    return response;
  };
  const outline = ask({ type: 'paper-rename-get-page-outline' });
  const lines: string[] = outline.outline.split('\n');
  const title = [lines.findIndex((line) => line.includes('고려 시대 사찰'))];
  const author = [lines.findIndex((line) => line.includes('박지훈'))];
  const build = { type: 'paper-rename-build-learned-adapter', outlineId: outline.outlineId };
  expect(ask({ ...build, picks: { title } }).success).toBe(false);
  expect(ask({ ...build, picks: { title, author } })).toMatchObject({
    success: true,
    preview: { title: '고려 시대 사찰 기와의 편년 연구', author: '박지훈' },
  });
  expect(messages.some((m) => m.type === 'paper-rename-set-user-adapter')).toBe(false);
});
it('자동 규칙 요청을 전달하지 못해도 페이지 수집을 중단하거나 요청을 반복하지 않는다', () => {
  const messages = run(null, undefined, true);
  expect(messages.filter((message) => message.type === 'llm-auto-rule')).toHaveLength(1);
  expect(messages.some((message) => message.type === 'paper-rename-set-user-adapter')).toBe(false);
});

it('표시 텍스트가 비어 있어도 본문의 학술 정보로 추출 규칙을 제안한다', () => {
  Object.defineProperty(document.body, 'innerText', { configurable: true, value: '' });
  try {
    const messages = run(null);
    expect(messages.filter((message) => message.type === 'llm-auto-rule')).toEqual([{ type: 'llm-auto-rule' }]);
  } finally {
    delete (document.body as unknown as { innerText?: string }).innerText;
  }
});

it.each([
  '<p>논문 초록과 저자, 학술지 정보를 소개하는 글입니다.</p>',
  '<h1>공지사항</h1>',
  '<h1></h1>',
  '<input type="password">',
  '<input type="password"><h1>논문 초록</h1>',
  '<meta name="citation_title" content="한빛고고학 연구"><meta name="citation_author" content="김지훈"><meta name="citation_journal_title" content="한빛사학"><h1>논문 초록</h1>',
])('일반 화면, 로그인, 표준 서지에는 추출 규칙을 제안하지 않는다 %#', (html) => {
  expect(run(null, html).some((m) => m.type === 'llm-auto-rule')).toBe(false);
});

it('본문이 충분한 논문은 머리글에 암호 입력이 있어도 표준 서지를 수집한다', () => {
  const html = `<meta name="citation_title" content="백제 토기 연구"><meta name="citation_author" content="김연구">
    <meta name="citation_journal_title" content="고고학보"><meta name="citation_publication_date" content="2024">
    <input type="password"><h1>백제 토기 연구</h1><p>${'고고학 연구 내용 '.repeat(100)}</p>`;
  const messages = run(null, html);
  expect(
    messages.filter((message) => message.type === 'paper-rename-download-context').at(-1)?.context.metadata,
  ).toMatchObject({ titleMain: '백제 토기 연구', authors: ['김연구'] });
});
