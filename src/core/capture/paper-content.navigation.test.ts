import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('새로고침 없이 상세 주소가 바뀌면 새 논문의 서지를 다시 수집한다', () => {
  vi.useFakeTimers();
  const browser = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
  const base = 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=';
  browser.setURL(base + 'first');
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '첫 번째 논문';
  const author = document.createElement('meta');
  author.name = 'citation_author';
  author.content = '홍길동';
  document.head.replaceChildren(title, author);
  document.body.replaceChildren();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  const contexts = () =>
    sendMessage.mock.calls
      .map((call) => call[0] as { type: string; context?: unknown })
      .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  expect(contexts()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'first',
        metadata: expect.objectContaining({ titleMain: '첫 번째 논문' }),
      }),
    }),
  );
  sendMessage.mockClear();
  title.content = '두 번째 논문';
  author.content = '김영희';
  browser.setURL(base + 'second');
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(300);
  expect(contexts()).toEqual([
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'second',
        metadata: expect.objectContaining({ titleMain: '두 번째 논문', authors: ['김영희'] }),
      }),
    }),
  ]);

  // 주소와 제목이 그대로면 같은 내용을 다시 보내지 않는다.
  sendMessage.mockClear();
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(1600);
  expect(contexts()).toEqual([]);

  // 주소가 그대로여도 화면 제목이 바뀌면 주기 확인으로 새 서지를 읽는다.
  title.content = '세 번째 논문';
  author.content = '박지훈';
  document.title = '세 번째 논문 상세';
  sendMessage.mockClear();
  vi.advanceTimersByTime(2300);
  expect(contexts()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'second',
        metadata: expect.objectContaining({ titleMain: '세 번째 논문', authors: ['박지훈'] }),
      }),
    }),
  );

  title.content = '네 번째 논문';
  author.content = '최연구';
  browser.setURL(base + 'fourth');
  sendMessage.mockClear();
  navigation.dispatchEvent(new Event('navigatesuccess'));
  vi.advanceTimersByTime(300);
  expect(contexts()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'fourth',
        metadata: expect.objectContaining({ titleMain: '네 번째 논문', authors: ['최연구'] }),
      }),
    }),
  );

  // 다음 화면의 서지가 아직 도착하지 않은 동안 이전 논문의 값을 새 주소로 보내지 않는다.
  browser.setURL(base + 'fifth');
  title.remove();
  author.remove();
  document.title = '';
  sendMessage.mockClear();
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(300);
  expect(contexts()).toEqual([]);
  title.content = '다섯 번째 논문';
  author.content = '이연구';
  document.head.append(title, author);
  vi.advanceTimersByTime(1200);
  expect(contexts()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'fifth',
        metadata: expect.objectContaining({ titleMain: '다섯 번째 논문', authors: ['이연구'] }),
      }),
    }),
  );

  // 잘못된 원문 URL 때문에 정상 서지 수집까지 실패하지 않는다.
  browser.setURL(base + 'sixth');
  title.content = '여섯 번째 논문';
  author.content = '박연구';
  const pdf = document.createElement('meta');
  pdf.name = 'citation_pdf_url';
  pdf.content = 'http://[';
  document.head.append(pdf);
  sendMessage.mockClear();
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(300);
  expect(contexts()).toContainEqual(
    expect.objectContaining({
      context: expect.objectContaining({
        pageUrl: base + 'sixth',
        downloadUrl: '',
        metadata: expect.objectContaining({ titleMain: '여섯 번째 논문', authors: ['박연구'] }),
      }),
    }),
  );

  // 수집 리스너가 설치된 다음 보고서 사이트로 이동해도 논문 정보를 보내지 않는다.
  browser.setURL('https://www.khs.go.kr/report/detail');
  window.dispatchEvent(new Event('popstate'));
  vi.advanceTimersByTime(300);
  const download = document.createElement('a');
  download.href = 'https://www.khs.go.kr/report.pdf';
  download.textContent = 'PDF 다운로드';
  document.body.append(download);
  sendMessage.mockClear();
  download.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()).toEqual([]);
});
