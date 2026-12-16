import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from './report-content';
import { REPORT_TIMING } from '../config/timing';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('다음 첨부 클릭을 기다리는 동안 확장 연결이 끊기면 선택을 복원하고 재시도를 허용한다', () => {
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
  type Listener = (message: unknown, sender: unknown, reply: (value: unknown) => void) => void;
  let listener!: Listener;
  const sent = vi.fn();
  const runtime = {
    sendMessage: sent as typeof sent | undefined,
    onMessage: {
      addListener(fn: Listener) {
        listener = fn;
      },
    },
  };
  vi.stubGlobal('chrome', { runtime });
  startReportContent();
  vi.advanceTimersByTime(5000);
  sent.mockClear();
  const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  boxes[0]!.checked = true;
  const downloadClick = vi.fn();
  document.getElementById('button_download')!.addEventListener('click', downloadClick);
  const all = document.getElementById('all')!;
  all.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(downloadClick).toHaveBeenCalledOnce();
  const first = sent.mock.calls.map(([message]) => message.context).find((context) => context?.queueOrder === '1');
  expect(first).toBeTruthy();
  const reply = vi.fn();
  listener(
    { type: 'arch-report-eminwon-queue-download-started', queueBatchId: first.queueBatchId, queueOrder: '1' },
    {},
    reply,
  );
  expect(reply).toHaveBeenCalledWith({ received: true });
  vi.advanceTimersByTime(REPORT_TIMING.EMINWON_QUEUE_AFTER_ACK_DELAY_MS);
  expect(boxes.map((box) => box.checked)).toEqual([false, true]);
  runtime.sendMessage = undefined;
  vi.advanceTimersByTime(REPORT_TIMING.EMINWON_QUEUE_CLICK_DELAY_MS);
  expect(downloadClick).toHaveBeenCalledOnce();
  expect(boxes.map((box) => box.checked)).toEqual([true, false]);
  runtime.sendMessage = sent;
  all.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(downloadClick).toHaveBeenCalledTimes(2);
});
