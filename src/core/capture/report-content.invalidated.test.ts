import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('확장 컨텍스트가 무효화되면 재전송을 멈추고 사이트 다운로드를 유지한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=1',
  );
  document.head.replaceChildren();
  const page = new DOMParser().parseFromString(
    `<table>
    <tr><td><input type="checkbox">왕궁리 조사 보고서 1권.pdf</td></tr>
    <tr><td><input type="checkbox">왕궁리 조사 보고서 2권.pdf</td></tr>
  </table><button id="button_download">다운로드</button><button id="all">전체 다운로드</button>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(page.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn(() => {
    throw new Error('Extension context invalidated.');
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener() {} } } });
  expect(() => {
    startReportContent();
    vi.advanceTimersByTime(5000);
  }).not.toThrow();
  expect(sendMessage).toHaveBeenCalledOnce();
  const button = document.getElementById('all')!;
  const nativeClick = vi.fn();
  button.addEventListener('click', nativeClick);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  button.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(nativeClick).toHaveBeenCalledOnce();
  expect(sendMessage).toHaveBeenCalledOnce();
});
