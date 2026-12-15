import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('dCollection 목록의 원문 다운로드는 같은 출처 상세에서 서지를 보완한다', async () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://univ.dcollection.net/srch/srchList',
  );
  document.head.replaceChildren();
  const link = document.createElement('a');
  link.href = 'https://univ.dcollection.net/common/orgView/ABC123';
  link.textContent = '원문 다운로드';
  document.body.replaceChildren(link);
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const fetch = vi.fn(async () =>
    new Response(
      '<html><head><meta name="citation_title" content="상세 페이지 제목"><meta name="citation_author" content="김연구"></head></html>',
      { headers: { 'content-type': 'text/html' } },
    ),
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://univ.dcollection.net/srch/srchDetail/ABC123',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  const messages = sendMessage.mock.calls.map((call) => call[0] as { type: string; context?: unknown });
  expect(messages.filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT)).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: 'https://univ.dcollection.net/srch/srchDetail/ABC123',
        downloadUrl: link.href,
        metadata: expect.objectContaining({ titleMain: '상세 페이지 제목', authors: ['김연구'] }),
      }),
    }),
  );
});
