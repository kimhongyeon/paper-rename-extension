import { afterEach, expect, it, vi } from 'vitest';
import * as paperDocument from '../extract/paper-document';
import { blankMetadata } from '../extract/paper-metadata';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  { url: 'https://www.riss.kr/search/Search.do?query=archaeology', source: 'RISS', title: '검색 화면 정보' },
  {
    url: 'https://univ.dcollection.net/srch/srchList',
    source: 'dCollection',
    title: 'dCollection 디지털 학술정보 유통시스템',
  },
  {
    url: 'https://univ.dcollection.net/srch/srchList',
    source: 'dCollection',
    title: '',
    yearOnly: true,
  },
])('목록 서지 대신 클릭한 결과 행의 논문 제목을 사용한다: $source', ({ url, source, title, yearOnly }) => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  document.head.replaceChildren();
  const row = document.createElement('div');
  row.className = 'item';
  row.append(document.createTextNode('백제 토기의 편년과 유통 연구\n김연구 | 한국고고학회 | 2024\n'));
  Object.defineProperty(row, 'innerText', {
    value: '백제 토기의 편년과 유통 연구\n김연구 | 한국고고학회 | 2024\nPDF 다운로드',
  });
  const link = document.createElement('a');
  link.href = new URL('/files/paper.pdf', url).href;
  link.textContent = 'PDF 다운로드';
  row.append(link);
  document.body.replaceChildren(row);
  vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
    ...blankMetadata(source, url),
    titleMain: title,
    authors: yearOnly ? [] : ['목록 담당자'],
    year: yearOnly ? '2024' : '',
  });
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({
        metadata: expect.objectContaining({ titleMain: '백제 토기의 편년과 유통 연구', authors: ['김연구'] }),
      }),
    }),
    expect.any(Function),
  );
});
