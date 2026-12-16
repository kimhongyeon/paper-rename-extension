import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('다운로드 조작은 논문 맥락을 보내고 중복 이벤트는 합치되 바뀐 주소는 다시 보낸다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1',
  );
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 문화 연구';
  const author = document.createElement('meta');
  author.name = 'citation_author';
  author.content = '김연구';
  document.head.replaceChildren(title, author);
  const link = document.createElement('a');
  link.href = 'https://www.kci.go.kr/a.pdf';
  link.textContent = 'PDF 다운로드';
  document.body.replaceChildren(link);
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } },
  });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  const contexts = () =>
    sendMessage.mock.calls
      .map((call) => call[0] as { type: string; context?: { downloadUrl: string } })
      .filter((message) => message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT);
  link.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()).toHaveLength(1);
  expect(contexts()[0]?.context).toMatchObject({
    downloadUrl: 'https://www.kci.go.kr/a.pdf',
    metadata: expect.objectContaining({ titleMain: '백제 문화 연구', authors: ['김연구'] }),
  });
  link.href = 'https://www.kci.go.kr/b.pdf';
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()).toHaveLength(2);
  expect(contexts()[1]?.context?.downloadUrl).toBe('https://www.kci.go.kr/b.pdf');
  link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(contexts()).toHaveLength(2);
  vi.advanceTimersByTime(301);
  link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(contexts()).toHaveLength(3);
  const ordinaryLink = document.createElement('a');
  ordinaryLink.href = 'https://www.kci.go.kr/article/2';
  ordinaryLink.textContent = '다른 논문 보기';
  document.body.append(ordinaryLink);
  ordinaryLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()).toHaveLength(3);
  vi.advanceTimersByTime(301);
  link.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
  expect(contexts()).toHaveLength(4);
  expect(contexts()[3]?.context?.downloadUrl).toBe('https://www.kci.go.kr/b.pdf');

  // 버튼 주변에 저자처럼 보이는 글만 있으면 상세 페이지의 검증된 서지를 유지한다.
  const container = document.createElement('div');
  container.className = 'item';
  container.append(document.createTextNode('저자 김다른 | 한국학회 | 한국고고학연구소 | 제42권 | 2024년\n'), link);
  document.body.append(container);
  vi.advanceTimersByTime(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()[4]?.context).toMatchObject({
    metadata: expect.objectContaining({ titleMain: '백제 문화 연구', authors: ['김연구'] }),
  });
  // 글자 대신 아이콘만 있는 PDF 링크도 주변의 다른 저자를 끌어오지 않는다.
  link.textContent = '';
  link.setAttribute('aria-label', 'PDF 다운로드');
  vi.advanceTimersByTime(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()[5]?.context).toMatchObject({
    metadata: expect.objectContaining({ titleMain: '백제 문화 연구', authors: ['김연구'] }),
  });
  // 글자가 전혀 없는 아이콘 링크도 현재 논문 서지를 유지한다.
  document.body.replaceChildren(link);
  vi.advanceTimersByTime(301);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(contexts()[6]?.context).toMatchObject({
    downloadUrl: 'https://www.kci.go.kr/b.pdf',
    metadata: expect.objectContaining({ titleMain: '백제 문화 연구', authors: ['김연구'] }),
  });
  // 페이지가 비표준 요소를 반환하더라도 확인된 현재 논문의 서지는 유지한다.
  Object.defineProperty(link, 'closest', {
    configurable: true,
    value: () => ({
      textContent: 'PDF 다운로드',
      getAttribute: (name: string) => (name === 'href' ? 'https://www.kci.go.kr/b.pdf' : null),
    }),
  });
  vi.advanceTimersByTime(301);
  expect(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).not.toThrow();
  expect(contexts()[7]?.context).toMatchObject({
    downloadUrl: 'https://www.kci.go.kr/b.pdf',
    metadata: expect.objectContaining({ titleMain: '백제 문화 연구', authors: ['김연구'] }),
  });
});
