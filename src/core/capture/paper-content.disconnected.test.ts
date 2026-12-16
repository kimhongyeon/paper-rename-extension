import { afterEach, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([new Error('Extension context invalidated.'), 'Extension context invalidated.'])(
  '확장 컨텍스트 무효화 오류가 %s여도 이후 전송을 중단하고 다운로드 클릭을 유지한다',
  (error) => {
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
      throw error;
    });
    vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
    startPaperContent();
    expect(sendMessage).toHaveBeenCalledOnce();
    const siteClick = vi.fn();
    link.addEventListener('click', siteClick);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(siteClick).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(6000);
    expect(sendMessage).toHaveBeenCalledOnce();
  },
);
