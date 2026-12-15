import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  absolutizeUrl,
  createPaperControlReader,
  detailUrlFromContainer,
  downloadUrlFromControl,
  extractStreamDocsIdFromJs,
  fetchSameOriginDocument,
  firstUrlFromJs,
  isRissDetailUrl,
  safeClosest,
} from './paper-capture';

beforeEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.riss.kr/search/list');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('논문 페이지 다운로드 링크', () => {
  it('자바스크립트에서 원문 주소와 뷰어 번호를 읽는다', () => {
    expect(firstUrlFromJs("open('https://files.example.org/paper.pdf')")).toBe('https://files.example.org/paper.pdf');
    expect(firstUrlFromJs("open('/download/paper')")).toBe('https://www.riss.kr/download/paper');
    expect(firstUrlFromJs('open()')).toBe('');
    expect(extractStreamDocsIdFromJs('streamdocsId=ABC123')).toBe('ABC123');
    expect(extractStreamDocsIdFromJs("viewer('123456789012')")).toBe('123456789012');
    expect(extractStreamDocsIdFromJs('')).toBe('');
    expect(extractStreamDocsIdFromJs('viewer()')).toBe('');
    const link = document.createElement('a');
    link.setAttribute('href', "javascript:viewer('123456789012')");
    expect(downloadUrlFromControl(link)).toBe(
      'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=123456789012',
    );
    link.setAttribute('href', '#');
    link.setAttribute('onclick', "open('/files/a.pdf')");
    expect(downloadUrlFromControl(link)).toBe('https://www.riss.kr/files/a.pdf');
    link.dataset.url = '/files/b.pdf';
    expect(downloadUrlFromControl(link)).toBe('https://www.riss.kr/files/b.pdf');
    expect(downloadUrlFromControl(null)).toBe('');
    expect(downloadUrlFromControl(document.createElement('button'))).toBe('');
  });

  it('안전하지 않은 선택자나 빈 주소는 무시한다', () => {
    const element = document.createElement('span');
    expect(safeClosest(element, '[')).toBeNull();
    expect(safeClosest(null, 'a')).toBeNull();
    expect(absolutizeUrl('javascript:alert(1)')).toBe('');
    expect(absolutizeUrl('#')).toBe('');
    expect(absolutizeUrl(null)).toBe('');
    expect(firstUrlFromJs(undefined)).toBe('');
    expect(absolutizeUrl('http://[')).toBe('http://[');
    expect(isRissDetailUrl('http://[')).toBe(false);
    expect(isRissDetailUrl('/other?x=DetailView.do')).toBe(false);
    expect(isRissDetailUrl('/detail/DetailView.do?x=1')).toBe(true);
  });

  it('목록 행의 상세 화면 주소를 링크 또는 onclick에서 읽는다', () => {
    const box = document.createElement('div');
    expect(detailUrlFromContainer(null)).toBe('');
    expect(detailUrlFromContainer(box)).toBe('');
    const a = document.createElement('a');
    box.append(a);
    a.setAttribute('href', '/detail/DetailView.do?id=1');
    expect(detailUrlFromContainer(box)).toBe('https://www.riss.kr/detail/DetailView.do?id=1');
    a.setAttribute('href', '#');
    a.setAttribute('onclick', "open('https://www.riss.kr/DetailView.do?id=2')");
    expect(detailUrlFromContainer(box)).toBe('https://www.riss.kr/DetailView.do?id=2');
    a.setAttribute('onclick', "open('/DetailView.do?id=3')");
    expect(detailUrlFromContainer(box)).toBe('https://www.riss.kr/DetailView.do?id=3');
    a.setAttribute('onclick', 'nothing()');
    expect(detailUrlFromContainer(box)).toBe('');
    expect(detailUrlFromContainer({ querySelector: () => ({}) })).toBe('');
  });

  it('컨트롤의 아이콘, 링크와 파일명을 판별한다', () => {
    const reader = createPaperControlReader({
      normalizeSpaces: (value) =>
        String(value ?? '')
          .replace(/\s+/g, ' ')
          .trim(),
      filenameFromUrl: (url) => String(url).split('/').pop() ?? '',
    });
    expect(reader.isLikelyDownloadControl(null)).toBe(false);
    expect(reader.controlText(null)).toBe('');
    expect(reader.sourceText(null)).toBe('');
    expect(reader.controlText({ querySelectorAll: () => [{}] })).toBe('');
    expect(reader.isLikelyDownloadControl({ getAttribute: (key) => (key === 'href' ? '/download' : null) })).toBe(
      false,
    );
    const button = document.createElement('button');
    const icon = document.createElement('img');
    icon.alt = 'PDF 다운로드';
    button.append(icon);
    expect(reader.isLikelyDownloadControl(button)).toBe(true);
    button.setAttribute('data-filename', '서지 자료.pdf');
    expect(reader.originalFilenameFromControl(button, '/file/a.pdf')).toBe('서지 자료.pdf');
    button.removeAttribute('data-filename');
    button.textContent = '자료.pdf';
    expect(reader.originalFilenameFromControl(button, '/file/a.pdf')).toBe('자료.pdf');
    expect(reader.originalFilenameFromControl(null, '/file/a.pdf')).toBe('a.pdf');
    const link = document.createElement('a');
    link.href = 'https://files.example.org/a.pdf';
    expect(reader.isLikelyDownloadControl(link)).toBe(true);
    link.href = 'https://files.example.org/download?id=3';
    expect(reader.isLikelyDownloadControl(link)).toBe(true);
    link.href = 'https://example.org/info';
    expect(reader.isLikelyDownloadControl(link)).toBe(false);
    expect(reader.originalFilenameFromControl(link, '/file/a.pdf')).toBe('a.pdf');
  });
});

describe('같은 출처의 상세 페이지 읽기', () => {
  it('다른 출처와 잘못된 주소는 요청하지 않는다', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await fetchSameOriginDocument('https://other.example/DetailView.do')).toBeNull();
    expect(await fetchSameOriginDocument('http://[')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('HTML만 파싱하고 실패한 응답과 네트워크 오류는 비운다', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('<title>논문 상세</title>', { headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('error', { status: 500 }))
      .mockResolvedValueOnce(new Response('pdf', { headers: { 'content-type': 'application/pdf' } }))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    expect((await fetchSameOriginDocument('/detail/DetailView.do'))?.title).toBe('논문 상세');
    expect(await fetchSameOriginDocument('/detail/DetailView.do')).toBeNull();
    expect(await fetchSameOriginDocument('/detail/DetailView.do')).toBeNull();
    expect(await fetchSameOriginDocument('/detail/DetailView.do')).toBeNull();
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: 'same-origin' });
  });

  it('다른 출처로 리디렉션된 응답은 버린다', async () => {
    const response = new Response('<title>외부</title>', { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(response, 'url', { value: 'https://other.example/detail' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    expect(await fetchSameOriginDocument('/detail/DetailView.do')).toBeNull();
  });

  it('상세 페이지 응답이 지연되면 요청을 중단한다', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(
      (_url: string, options: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    vi.stubGlobal('fetch', fetch);
    const result = fetchSameOriginDocument('/detail/DetailView.do');
    await vi.advanceTimersByTimeAsync(1800);
    expect(await result).toBeNull();
    expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  });

  it('중단 기능이 없는 환경에서도 응답을 읽는다', async () => {
    vi.stubGlobal('AbortController', undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<title>상세</title>', { headers: { 'content-type': 'text/html' } })),
    );
    expect((await fetchSameOriginDocument('/detail/DetailView.do'))?.title).toBe('상세');
  });
});
