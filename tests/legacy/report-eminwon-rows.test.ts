// 2.18: e-minwon 페이지에서 상세 표가 없을 때 보이는 파일 행(체크박스 + PDF 이름)으로 컨텍스트를 만드는 경로.
// 이 경로는 다른 테스트가 지나지 않아, 코어 분해 때 함수 연결이 빠진 것을 잡지 못했다.
// startReportContent()는 window·document에 리스너를 남기므로 이 파일은 한 인스턴스만 띄운다.
import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from '../../src/core/capture/report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fileRow(name: string) {
  const tr = document.createElement('tr');
  const check = document.createElement('td');
  const box = document.createElement('input');
  box.type = 'checkbox';
  check.append(box);
  const title = document.createElement('td');
  title.textContent = name;
  tr.append(check, title);
  return tr;
}

it('visible e-minwon file rows become contexts for the queue', () => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=1',
  );
  const table = document.createElement('table');
  table.append(fileRow('울산 서하리 240-1번지 유적 1권.pdf'), fileRow('울산 서하리 240-1번지 유적 2권.pdf'));
  document.head.replaceChildren();
  document.body.replaceChildren(table);
  const listeners: Array<(message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => unknown> = [];
  const sendMessage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-id', sendMessage, onMessage: { addListener: (fn: never) => listeners.push(fn) } },
    storage: {
      sync: { get: (_key: string, cb: (result: Record<string, unknown>) => void) => cb({}) },
      onChanged: { addListener() {} },
    },
  });
  vi.useFakeTimers();
  startReportContent();
  const responses: Array<{ contexts?: Array<{ fileTitle?: string }> }> = [];
  listeners.forEach((fn) =>
    fn({ type: 'arch-report-eminwon-get-contexts' }, {}, (value) => responses.push(value as never)),
  );
  const contexts = responses.find((value) => value && value.contexts)?.contexts || [];
  expect(contexts.map((context) => context.fileTitle)).toEqual([
    '울산 서하리 240-1번지 유적 1권.pdf',
    '울산 서하리 240-1번지 유적 2권.pdf',
  ]);

  const boxes = Array.from(table.querySelectorAll('input'));
  boxes.forEach((box) => {
    box.checked = true;
  });
  const button = document.createElement('button');
  button.id = 'button_download';
  button.textContent = '다운로드';
  document.body.append(button);
  const started: boolean[][] = [];
  button.addEventListener('click', () => started.push(boxes.map((box) => box.checked)));
  // Chrome은 같은 요소의 click()이 끝나기 전 다시 호출한 click()을 무시한다.
  const click = button.click.bind(button);
  let clicking = false;
  button.click = () => {
    if (clicking) return;
    clicking = true;
    try {
      click();
    } finally {
      clicking = false;
    }
  };
  button.click();
  vi.advanceTimersByTime(200);
  expect(started).toEqual([[true, false]]);
  const first = sendMessage.mock.calls.map(([msg]) => msg.context).find((ctx) => ctx?.queueOrder === '1');
  listeners.forEach((fn) =>
    fn(
      { type: 'arch-report-eminwon-queue-download-started', queueBatchId: first.queueBatchId, queueOrder: '1' },
      {},
      () => {},
    ),
  );
  vi.advanceTimersByTime(600);
  expect(started).toEqual([
    [true, false],
    [false, true],
  ]);
});
