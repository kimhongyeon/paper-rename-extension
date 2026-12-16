import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('보고서 페이지를 연 뒤 메시지 전송 기능이 사라지면 전체 다운로드를 가로채지 않는다', () => {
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
  const runtime = { sendMessage: vi.fn() as (() => void) | undefined, onMessage: { addListener() {} } };
  vi.stubGlobal('chrome', { runtime });
  startReportContent();
  vi.advanceTimersByTime(5000);
  runtime.sendMessage = undefined;
  const button = document.getElementById('all')!;
  const nativeClick = vi.fn();
  button.addEventListener('click', nativeClick);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  button.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(nativeClick).toHaveBeenCalledOnce();

  runtime.sendMessage = vi.fn();
  const checkboxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  checkboxes[0]!.checked = true;
  const individual = document.getElementById('button_download')!;
  const individualClick = vi.fn();
  individual.addEventListener('click', individualClick);
  const queued = new MouseEvent('click', { bubbles: true, cancelable: true });
  button.dispatchEvent(queued);
  expect(queued.defaultPrevented).toBe(true);
  expect(individualClick).toHaveBeenCalledOnce();
  runtime.sendMessage = undefined;
  vi.advanceTimersByTime(30_000);
  expect(individualClick).toHaveBeenCalledOnce();
  expect(checkboxes.map((box) => box.checked)).toEqual([true, false]);

  runtime.sendMessage = vi.fn();
  const retry = new MouseEvent('click', { bubbles: true, cancelable: true });
  button.dispatchEvent(retry);
  expect(retry.defaultPrevented).toBe(true);
  expect(individualClick).toHaveBeenCalledTimes(2);
  runtime.sendMessage = vi.fn(() => {
    throw new Error('Extension context invalidated.');
  });
  vi.advanceTimersByTime(30_000);
  expect(individualClick).toHaveBeenCalledTimes(2);
  expect(checkboxes.map((box) => box.checked)).toEqual([true, false]);
});
