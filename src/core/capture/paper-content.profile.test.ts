import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';
import * as paperDocument from '../extract/paper-document';
import { blankMetadata } from '../extract/paper-metadata';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('학술 메타데이터가 있는 ResearchGate 프로필도 다른 논문 행을 현재 서지로 추정하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.researchgate.net/profile/Researcher',
  );
  const tags = [
    ['citation_title', '연구자의 고고학 연구'],
    ['citation_author', '김연구'],
    ['citation_publication_date', '2024'],
  ].map(([name, content]) => {
    const meta = document.createElement('meta');
    meta.name = name!;
    meta.content = content!;
    return meta;
  });
  document.head.replaceChildren(...tags);
  const row = document.createElement('article');
  row.append(document.createTextNode('다른 논문의 긴 제목과 출판 정보입니다\n이다른 | 한국학회 | 2023\n'));
  const link = document.createElement('a');
  link.href = 'https://www.researchgate.net/file/paper.pdf';
  link.textContent = 'PDF 다운로드';
  row.append(link);
  document.body.replaceChildren(row);
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
    ...blankMetadata('ResearchGate', location.href),
    titleMain: '연구자의 고고학 연구',
    authors: ['김연구'],
  });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ metadata: expect.objectContaining({ titleMain: '연구자의 고고학 연구' }) }),
    }),
    expect.any(Function),
  );
});
