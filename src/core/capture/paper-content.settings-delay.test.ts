import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([true, false])('설정 조회가 늦어도 논문 수집 켜짐=%s에 따라 동작한다', (enabled) => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/detail/1');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 문화 연구';
  document.head.replaceChildren(title);
  document.body.replaceChildren();
  type Callback = (settings: unknown) => void;
  let finish!: Callback;
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } },
    storage: {
      sync: {
        get: (_keys: unknown, callback: Callback) => {
          finish = callback;
        },
      },
    },
  });
  startPaperContent();
  vi.advanceTimersByTime(300);
  expect(sendMessage).not.toHaveBeenCalled();
  finish({ settings: { enabled: { paper: enabled } } });
  vi.advanceTimersByTime(1000);
  const contexts = sendMessage.mock.calls
    .map(([message]) => message as { type: string })
    .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  expect(contexts).toHaveLength(enabled ? 1 : 0);
});
