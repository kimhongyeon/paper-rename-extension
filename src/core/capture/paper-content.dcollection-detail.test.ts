import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('dCollection 상세 페이지에서는 같은 상세를 다시 가져오지 않는다', async () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://univ.dcollection.net/srch/srchDetail/ABC123',
  );
  const parsed = new DOMParser().parseFromString(
    '<head><meta name="citation_title" content="백제 문화의 연구"><meta name="citation_author" content="김연구"></head><body><a href="/common/orgView/ABC123">원문 다운로드</a></body>',
    'text/html',
  );
  document.head.replaceChildren(...Array.from(parsed.head.childNodes, (node) => document.importNode(node, true)));
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  document.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).not.toHaveBeenCalled();
  expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ metadata: expect.objectContaining({ titleMain: '백제 문화의 연구' }) }),
    }),
  );
});
