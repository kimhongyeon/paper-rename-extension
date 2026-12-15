import { afterEach, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('꺼진 논문 수집을 켜면 학습 규칙을 다시 읽고 현재 서지를 전송한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=ART123456',
  );
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 고고학 연구';
  const author = document.createElement('meta');
  author.name = 'citation_author';
  author.content = '홍길동';
  document.head.replaceChildren(title, author);
  document.body.replaceChildren();
  let enabled = false;
  let changed: ((changes: Record<string, unknown>, area: string) => void) | undefined;
  const messages: Array<{ type: string; context?: { metadata?: { titleMain?: string } } }> = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      onMessage: { addListener() {} },
      sendMessage(message: { type: string }, callback?: (value?: unknown) => void) {
        messages.push(message);
        callback?.(
          message.type === 'paper-rename-get-user-adapter' ? { host: 'www.kci.go.kr', adapter: null } : undefined,
        );
      },
    },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { paper: enabled } } }),
      },
      onChanged: {
        addListener: (fn: typeof changed) => {
          changed = fn;
        },
      },
    },
  });
  startPaperContent();
  vi.advanceTimersByTime(5000);
  expect(messages).toEqual([]);
  enabled = true;
  changed!({ settings: { newValue: {} } }, 'local');
  expect(messages).toEqual([]);
  changed!({ settings: { newValue: {} } }, 'sync');
  expect(messages.some((message) => message.type === 'paper-rename-get-user-adapter')).toBe(true);
  expect(messages.some((message) => message.context?.metadata?.titleMain === '백제 고고학 연구')).toBe(true);
  const link = document.createElement('a');
  link.href = 'https://www.kci.go.kr/paper.pdf';
  link.textContent = 'PDF 다운로드';
  document.body.append(link);
  messages.length = 0;
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(messages.some((message) => message.type === 'paper-rename-download-context')).toBe(true);
  enabled = false;
  changed!({ settings: { newValue: {} } }, 'sync');
  messages.length = 0;
  vi.advanceTimersByTime(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(messages.some((message) => message.type === 'paper-rename-download-context')).toBe(false);
});

it('서지 태그가 있는 미등록 사이트는 다시 켰을 때 사이트 규칙을 묻지 않고 현재 논문을 수집한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://unknown-journal.example.org/article/1',
  );
  const tags = [
    ['citation_title', '백제 토기의 교류'],
    ['citation_author', '김연구'],
    ['citation_publication_date', '2024'],
  ].map(([name, content]) => {
    const meta = document.createElement('meta');
    meta.name = name!;
    meta.content = content!;
    return meta;
  });
  document.head.replaceChildren(...tags);
  document.body.replaceChildren();
  let enabled = false;
  let changed!: (changes: Record<string, unknown>, area: string) => void;
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { paper: enabled } } }),
      },
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
    },
  });
  startPaperContent();
  vi.advanceTimersByTime(5000);
  expect(sendMessage).not.toHaveBeenCalled();
  enabled = true;
  changed({ settings: { newValue: {} } }, 'sync');
  const messages = sendMessage.mock.calls.map(([message]) => message);
  expect(messages).not.toContainEqual(expect.objectContaining({ type: 'paper-rename-get-user-adapter' }));
  expect(messages).toContainEqual(
    expect.objectContaining({
      type: 'paper-rename-download-context',
      context: expect.objectContaining({ metadata: expect.objectContaining({ titleMain: '백제 토기의 교류' }) }),
    }),
  );
});
