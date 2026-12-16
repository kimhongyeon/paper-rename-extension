import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { blankMetadata } from '../extract/paper-metadata';
import * as paperDocument from '../extract/paper-document';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('저자 정보가 손상돼도 제목이 있는 논문의 다운로드 맥락을 처리한다', () => {
  vi.useFakeTimers();
  const url = 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1';
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  document.head.replaceChildren();
  const link = document.createElement('a');
  link.href = 'https://www.kci.go.kr/paper.pdf';
  link.textContent = 'PDF 다운로드';
  document.body.replaceChildren(link);
  vi.spyOn(paperDocument, 'extractPaperMetadata').mockReturnValue({
    ...blankMetadata('KCI', url),
    titleMain: '백제 토기 연구',
    authors: null as unknown as string[],
  });
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  vi.advanceTimersByTime(500);
  sendMessage.mockClear();
  expect(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).not.toThrow();
  expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
    expect.objectContaining({
      type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({
        downloadUrl: link.href,
        metadata: expect.objectContaining({ titleMain: '백제 토기 연구' }),
      }),
    }),
  );
});
