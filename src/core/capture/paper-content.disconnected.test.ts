import { afterEach, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('확장 컨텍스트가 무효화되면 이후 수집 시 메시지를 반복해서 보내지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1',
  );
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 문화 연구';
  document.head.replaceChildren(title);
  const link = document.createElement('a');
  link.href = 'https://www.kci.go.kr/file.pdf';
  link.textContent = 'PDF 다운로드';
  document.body.replaceChildren(link);
  const sendMessage = vi.fn(() => {
    throw new Error('Extension context invalidated.');
  });
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  startPaperContent();
  expect(sendMessage).toHaveBeenCalledOnce();
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(6000);
  expect(sendMessage).toHaveBeenCalledOnce();
});
