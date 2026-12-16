import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('상세 조회가 실패해도 목록에서 누른 학위논문의 RISS 자료 주소를 보존한다', async () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.riss.kr/search/Search.do?query=thesis',
  );
  document.head.replaceChildren();
  const parsed = new DOMParser().parseFromString(
    `<div class="item"><a href="/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&amp;control_no=ABC">백제 토성 연구</a>
    <p class="etc"><span class="writer">성윤아</span> <span class="assigned">고려대학교 대학원</span> 2011</p>
    <button id="thesis">원문보기</button></div>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('blocked')));
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  document.querySelector('#thesis')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({
        rissThesisDetailUrl:
          'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=ABC',
        metadata: expect.objectContaining({ authors: ['성윤아'], publisher: '고려대학교 대학원' }),
      }),
    }),
  );
});
