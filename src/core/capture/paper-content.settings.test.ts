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
