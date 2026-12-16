import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([undefined, { runtime: {} }])(
  '보고서 확장 런타임이 없으면 초기화를 건너뛰고 다운로드를 유지한다: %j',
  (chromeApi) => {
    vi.useFakeTimers();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
      'https://www.cihc.or.kr/report/view/1',
    );
    document.head.replaceChildren();
    const link = document.createElement('a');
    link.dataset.url = 'https://www.cihc.or.kr/files/report.pdf';
    link.textContent = '보고서 다운로드';
    document.body.replaceChildren(link);
    vi.stubGlobal('chrome', chromeApi);
    expect(() => {
      startReportContent();
      vi.advanceTimersByTime(5000);
    }).not.toThrow();
    const nativeClick = vi.fn();
    link.addEventListener('click', nativeClick);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    expect(() => link.dispatchEvent(event)).not.toThrow();
    expect(event.defaultPrevented).toBe(false);
    expect(nativeClick).toHaveBeenCalledOnce();
  },
);
