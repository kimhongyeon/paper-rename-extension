import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('전체 다운로드를 행별 클릭으로 바꾸고 같은 클릭의 중복 실행을 막는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.cihc.or.kr/report/1');
  document.head.replaceChildren();
  const parsed = new DOMParser().parseFromString(
    `<button id="bulk">전체 다운로드</button><table>
     <tr><td><input type="checkbox"><button data-url="https://www.cihc.or.kr/1.pdf">다운로드 1</button></td></tr>
     <tr><td><input type="checkbox"><button data-url="https://www.cihc.or.kr/2.pdf">다운로드 2</button></td></tr>
     </table>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-url]'));
  const clicks = buttons.map(() => vi.fn());
  buttons.forEach((button, index) => button.addEventListener('click', clicks[index]!));
  vi.stubGlobal('chrome', { runtime: { id: 'test', sendMessage: vi.fn(), onMessage: { addListener() {} } } });
  startReportContent();
  const bulk = document.querySelector('#bulk')!;
  const pointer = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  bulk.dispatchEvent(pointer);
  bulk.dispatchEvent(click);
  bulk.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(pointer.defaultPrevented).toBe(true);
  expect(click.defaultPrevented).toBe(true);
  vi.advanceTimersByTime(0);
  expect(clicks[0]).toHaveBeenCalledOnce();
  expect(clicks[1]).not.toHaveBeenCalled();
  vi.advanceTimersByTime(300);
  expect(clicks[1]).toHaveBeenCalledOnce();
  expect(clicks[0]).toHaveBeenCalledOnce();

  // 개별 다운로드 대상이 없으면 원래 일괄 다운로드를 막지 않는다.
  document.querySelector('table')!.remove();
  const noTargets = new MouseEvent('click', { bubbles: true, cancelable: true });
  bulk.dispatchEvent(noTargets);
  expect(noTargets.defaultPrevented).toBe(false);
  const backgroundClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  document.dispatchEvent(backgroundClick);
  expect(backgroundClick.defaultPrevented).toBe(false);
  vi.advanceTimersByTime(500);
  expect(clicks[0]).toHaveBeenCalledOnce();
  expect(clicks[1]).toHaveBeenCalledOnce();
});
