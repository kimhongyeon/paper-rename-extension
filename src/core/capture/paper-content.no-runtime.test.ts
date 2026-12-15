import { afterEach, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('확장 런타임이 처음부터 없으면 초기화가 실패하지 않고 사이트 다운로드도 유지한다', () => {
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
  vi.stubGlobal('chrome', undefined);
  expect(() => {
    startPaperContent();
    vi.advanceTimersByTime(5000);
  }).not.toThrow();
  const nativeClick = vi.fn();
  link.addEventListener('click', nativeClick);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  expect(() => link.dispatchEvent(event)).not.toThrow();
  expect(event.defaultPrevented).toBe(false);
  expect(nativeClick).toHaveBeenCalledOnce();
});
