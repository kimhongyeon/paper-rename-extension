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
  const fetch = vi.fn(
    async () =>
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

  // 다른 항목의 상세 조회가 실패하면 이전 항목의 서지를 재사용하지 않는다.
  fetch.mockRejectedValueOnce(new Error('network unavailable'));
  link.href = 'https://univ.dcollection.net/common/orgView/DEF456';
  sendMessage.mockClear();
  await vi.advanceTimersByTimeAsync(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenLastCalledWith(
    'https://univ.dcollection.net/srch/srchDetail/DEF456',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  expect(
    sendMessage.mock.calls
      .map(([message]) => message as { type: string })
      .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT),
  ).toEqual([]);

  // 상세 페이지가 열려도 서지가 없으면 빈 정보나 이전 논문을 전송하지 않는다.
  fetch.mockResolvedValueOnce(
    new Response('<html><body>점검 중</body></html>', { headers: { 'content-type': 'text/html' } }),
  );
  link.href = 'https://univ.dcollection.net/common/orgView/GHI789';
  sendMessage.mockClear();
  await vi.advanceTimersByTimeAsync(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenLastCalledWith(
    'https://univ.dcollection.net/srch/srchDetail/GHI789',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  expect(
    sendMessage.mock.calls
      .map(([message]) => message as { type: string })
      .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT),
  ).toEqual([]);

  // 항목 번호가 없는 주소에서는 상세 주소를 추측하거나 직전 논문 정보를 쓰지 않는다.
  link.href = 'https://univ.dcollection.net/files/paper.pdf';
  fetch.mockClear();
  sendMessage.mockClear();
  await vi.advanceTimersByTimeAsync(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).not.toHaveBeenCalled();
  expect(
    sendMessage.mock.calls
      .map(([message]) => message as { type: string })
      .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT),
  ).toEqual([]);
});
