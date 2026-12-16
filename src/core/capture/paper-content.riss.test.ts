import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('RISS 검색 결과의 원문 다운로드는 상세 페이지의 서지로 보완한다', async () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.riss.kr/search/Search.do?query=archaeology',
  );
  const listTitle = document.createElement('meta');
  listTitle.name = 'citation_title';
  listTitle.content = '한국 고고학 자료 안내';
  const listAuthor = document.createElement('meta');
  listAuthor.name = 'citation_author';
  listAuthor.content = '안내 담당자';
  document.head.replaceChildren(listTitle, listAuthor);
  const parsed = new DOMParser().parseFromString(
    `<div class="item"><a href="/search/detail/DetailView.do?control_no=A1">백제 문화의 연구</a>
     <span>김연구, 백제학보 2022 한국 고고학 연구 논문 자료입니다</span>
     <a id="download" href="/download/paper.pdf">원문 다운로드</a></div>
     <div class="item"><a href="/search/detail/DetailView.do?control_no=B2">신라 고분의 연구</a>
     <p class="etc"><span class="writer">이연구</span> <span class="assigned">신라학회</span> <span>신라학보</span> <span>2023</span></p>
     <a id="second" href="/download/second.pdf">원문 다운로드</a></div>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  document
    .querySelectorAll('#download, #second')
    .forEach((link) => link.addEventListener('click', (event) => event.preventDefault()));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const fetch = vi.fn(
    async () =>
      new Response(
        '<html><head><meta name="citation_title" content="백제 문화의 연구"><meta name="citation_author" content="김연구"><meta name="citation_publication_date" content="2022"></head></html>',
        { headers: { 'content-type': 'text/html' } },
      ),
  );
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  document.querySelector('#download')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  const messages = sendMessage.mock.calls.map((call) => call[0] as { type: string; context?: unknown });
  expect(messages.filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT)).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        metadata: expect.objectContaining({ titleMain: '백제 문화의 연구', authors: ['김연구'], year: '2022' }),
      }),
    }),
  );
  // 표시용 텍스트를 읽지 못해도 목록 항목의 텍스트로 해당 논문을 구분한다.
  Object.defineProperty(document.querySelector('#second')!.closest('.item')!, 'innerText', {
    configurable: true,
    value: '',
  });
  fetch.mockRejectedValueOnce(new Error('network unavailable'));
  sendMessage.mockClear();
  document.querySelector('#second')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenLastCalledWith(
    'https://www.riss.kr/search/detail/DetailView.do?control_no=B2',
    expect.objectContaining({ credentials: 'same-origin' }),
  );
  const secondMessages = sendMessage.mock.calls.map(
    ([message]) => message as { type: string; context?: { metadata?: { titleMain?: string } } },
  );
  const contexts = secondMessages.filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  expect(contexts.length).toBeGreaterThan(0);
  expect(contexts.every((message) => message.context?.metadata?.titleMain !== '백제 문화의 연구')).toBe(true);
  expect(contexts.at(-1)?.context?.metadata?.titleMain).toContain('신라');
  expect(contexts.at(-1)?.context?.metadata).toMatchObject({
    authors: ['이연구'],
    publisher: '신라학회',
    journalName: '신라학보',
  });

  // 상세 페이지가 오류 화면처럼 서지 없이 응답하면 목록에서 읽은 서지만 유지한다.
  await vi.advanceTimersByTimeAsync(500);
  fetch.mockResolvedValueOnce(
    new Response('<html><head></head><body></body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  );
  sendMessage.mockClear();
  document.querySelector('#second')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenCalledTimes(3);
  const emptyDetailContexts = sendMessage.mock.calls
    .map(([message]) => message as { type: string; context?: { pageUrl?: string; metadata?: { titleMain?: string } } })
    .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  expect(emptyDetailContexts).toHaveLength(1);
  expect(emptyDetailContexts[0]?.context?.metadata?.titleMain).toContain('신라');
  expect(emptyDetailContexts[0]?.context?.pageUrl).toBe('https://www.riss.kr/search/Search.do?query=archaeology');

  // 상세 화면에 학술지만 있고 저자가 없으면 목록에서 읽은 저자를 지우지 않는다.
  Object.defineProperty(document.querySelector('#second')!.closest('.item')!, 'innerText', {
    configurable: true,
    value: '신라 고분의 연구\n이연구 | 신라학보 | 2023\n원문 다운로드',
  });
  await vi.advanceTimersByTimeAsync(500);
  fetch.mockResolvedValueOnce(
    new Response('<html><head><meta name="citation_journal_title" content="신라학보"></head></html>', {
      headers: { 'content-type': 'text/html' },
    }),
  );
  sendMessage.mockClear();
  document.querySelector('#second')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.advanceTimersByTimeAsync(20);
  expect(fetch).toHaveBeenCalledTimes(4);
  const supplemented = sendMessage.mock.calls
    .map(([message]) => message as { type: string; context?: { pageUrl?: string; metadata?: unknown } })
    .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  expect(supplemented).toHaveLength(2);
  expect(supplemented[1]?.context).toMatchObject({
    pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=B2',
    metadata: { titleMain: '신라 고분의 연구', authors: ['이연구'], journalName: '신라학보' },
  });
});
