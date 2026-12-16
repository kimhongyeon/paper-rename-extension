// B2(PLAN.md 8절): 일반 "일괄 다운로드" 우회가 클릭 한 번에 여러 번 실행되지 않는다.
// 원본은 pointerdown·mousedown·click 모두에서 우회를 돌려, 한 번 누르면 각 행의 다운로드 버튼이 여러 번 눌렸다.
// startReportContent()는 window·document에 리스너를 남기므로 이 파일은 한 인스턴스만 띄운다.
import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from '../../src/core/capture/report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function row(index: number, counts: number[]) {
  const tr = document.createElement('tr');
  const cell = document.createElement('td');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  const link = document.createElement('a');
  link.href = '#';
  link.dataset.url = `/upload/report/file${index}.pdf`;
  link.dataset.filename = `파일${index}.pdf`;
  link.textContent = '다운로드';
  link.addEventListener('click', (event) => {
    event.preventDefault();
    counts[index] = (counts[index] ?? 0) + 1;
  });
  cell.append(checkbox, link);
  tr.append(cell);
  return tr;
}

it('one press on a bulk download button clicks each row download once', () => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.heritage.go.kr/heri/report/list.do',
  );
  const counts = [0, 0];
  const table = document.createElement('table');
  table.append(row(0, counts), row(1, counts));
  const bulk = document.createElement('button');
  bulk.type = 'button';
  bulk.textContent = '일괄 다운로드';
  document.body.replaceChildren(table, bulk);
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-id', sendMessage() {}, onMessage: { addListener() {} } },
    storage: {
      sync: { get: (_key: string, cb: (result: Record<string, unknown>) => void) => cb({}) },
      onChanged: { addListener() {} },
    },
  });
  vi.useFakeTimers();
  startReportContent();
  vi.runOnlyPendingTimers();

  // 사이트가 mousedown에서 ZIP을 시작해도(원래처럼) 막는다.
  let siteMousedown = 0;
  bulk.addEventListener('mousedown', () => {
    siteMousedown += 1;
  });
  // 마우스로 한 번 누름: pointerdown → mousedown → click
  const pressed: Event[] = [];
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    const EventType = type === 'pointerdown' ? PointerEvent : MouseEvent;
    const event = new EventType(type, { bubbles: true, cancelable: true });
    pressed.push(event);
    bulk.dispatchEvent(event);
  }
  expect(pressed.map((event) => event.defaultPrevented)).toEqual([true, true, true]);
  expect(siteMousedown).toBe(0);
  vi.advanceTimersByTime(2000);
  expect(counts).toEqual([1, 1]);

  // 키보드로 한 번 누름: keydown(Enter) 뒤 브라우저가 click을 만든다
  bulk.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  bulk.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(2000);
  expect(counts).toEqual([2, 2]);

  // 더블클릭(1초 안에 두 번)은 한 번으로 친다
  bulk.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(100);
  bulk.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  vi.advanceTimersByTime(2000);
  expect(counts).toEqual([3, 3]);
});
