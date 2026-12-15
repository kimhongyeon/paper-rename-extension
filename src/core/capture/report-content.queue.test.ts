import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('e-minwon 대기열은 파일 정보와 다운로드 버튼이 갖춰질 때만 시작한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=1',
  );
  document.head.replaceChildren();
  document.body.replaceChildren();
  type Listener = (message: unknown, sender: unknown, callback: (value: unknown) => void) => void;
  let listener: Listener | undefined;
  let changed!: (changes: Record<string, unknown>, area: string) => void;
  let enabled = true;
  const sent = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test-id',
      sendMessage: sent,
      onMessage: {
        addListener(fn: Listener) {
          listener = fn;
        },
      },
    },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { report: enabled } } }),
      },
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
    },
  });
  startReportContent();
  // 문서 자체에 전달된 클릭은 다운로드 요소가 아니므로 사이트 동작을 방해하지 않는다.
  sent.mockClear();
  const documentClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  expect(() => document.dispatchEvent(documentClick)).not.toThrow();
  expect(documentClick.defaultPrevented).toBe(false);
  expect(sent).not.toHaveBeenCalled();
  const help = document.createElement('button');
  help.textContent = '도움말';
  document.body.append(help);
  const helpClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  sent.mockClear();
  help.dispatchEvent(helpClick);
  expect(helpClick.defaultPrevented).toBe(false);
  expect(sent).not.toHaveBeenCalled();
  help.remove();
  const unreadyAll = document.createElement('button');
  unreadyAll.textContent = '전체 다운로드';
  document.body.append(unreadyAll);
  const nativeClick = vi.fn();
  unreadyAll.addEventListener('click', nativeClick);
  const originalConsole = globalThis.console;
  vi.stubGlobal('console', { ...originalConsole, warn: undefined });
  try {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    unreadyAll.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(nativeClick).toHaveBeenCalledOnce();
  } finally {
    vi.stubGlobal('console', originalConsole);
  }
  const stringify = vi.spyOn(JSON, 'stringify').mockImplementation(() => {
    throw new Error('cannot serialize diagnostic');
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    unreadyAll.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(nativeClick).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[object Object]'));
  } finally {
    stringify.mockRestore();
    warn.mockRestore();
  }
  unreadyAll.remove();
  const ask = () => {
    const callback = vi.fn();
    listener!({ type: 'arch-report-start-eminwon-download-queue' }, {}, callback);
    return callback.mock.calls[0]?.[0];
  };
  const unrelatedReply = vi.fn();
  listener!({ type: 'unrelated-message' }, {}, unrelatedReply);
  expect(unrelatedReply).not.toHaveBeenCalled();
  expect(ask()).toMatchObject({ started: false, reason: 'no-eminwon-contexts' });
  const emptyTitle = vi.fn();
  listener!({ type: 'arch-report-get-title' }, {}, emptyTitle);
  expect(emptyTitle).not.toHaveBeenCalled();
  const unsolicitedAck = vi.fn();
  listener!(
    { type: 'arch-report-eminwon-queue-download-started', queueBatchId: 'unknown', queueOrder: '1' },
    {},
    unsolicitedAck,
  );
  expect(unsolicitedAck).toHaveBeenCalledExactlyOnceWith({ received: false });
  // 번호뿐인 첨부명은 보고서 제목으로 사용할 수 없다.
  const unnamedRow = document.createElement('label');
  const unnamedBox = document.createElement('input');
  unnamedBox.type = 'checkbox';
  unnamedRow.append(unnamedBox, document.createTextNode('-1.pdf'));
  document.body.append(unnamedRow);
  const unnamedReply = vi.fn();
  listener!({ type: 'arch-report-eminwon-get-contexts' }, {}, unnamedReply);
  expect(unnamedReply).toHaveBeenCalledWith({ contexts: [] });
  unnamedRow.remove();
  const script = document.createElement('script');
  script.textContent = `RAONKUPLOAD.AddUploadedFile('1', "왕궁리 조사 1권.pdf", "id1", "1");
    RAONKUPLOAD.AddUploadedFile('2', "왕궁리 조사 2권.pdf", "id2", "1");`;
  const unreadyButton = document.createElement('button');
  unreadyButton.id = 'button_download';
  unreadyButton.textContent = '다운로드';
  const unreadyClick = vi.fn();
  unreadyButton.addEventListener('click', unreadyClick);
  document.body.append(script, unreadyButton);
  sent.mockClear();
  expect(ask()).toMatchObject({ started: false, reason: 'no-file-checkboxes' });
  expect(unreadyClick).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
  unreadyButton.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  unreadyButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(sent).not.toHaveBeenCalled();
  script.remove();
  unreadyButton.remove();
  const table = document.createElement('table');
  for (const index of [1]) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    const box = document.createElement('input');
    box.type = 'checkbox';
    cell.append(box, document.createTextNode(`왕궁리 조사 보고서 ${index}권.pdf`));
    row.append(cell);
    table.append(row);
  }
  document.body.append(table);
  const duplicateRow = table.querySelector('tr')!.cloneNode(true);
  table.append(duplicateRow);
  const duplicateReply = vi.fn();
  listener!({ type: 'arch-report-eminwon-get-contexts' }, {}, duplicateReply);
  expect(duplicateReply).toHaveBeenCalledWith({
    contexts: [expect.objectContaining({ fileTitle: '왕궁리 조사 보고서 1권.pdf' })],
  });
  duplicateRow.parentNode!.removeChild(duplicateRow);
  const singleDownload = document.createElement('button');
  singleDownload.id = 'button_download';
  singleDownload.textContent = '다운로드';
  const singleAll = document.createElement('button');
  singleAll.textContent = '전체 다운로드';
  document.body.append(singleDownload, singleAll);
  table.querySelector('input')!.checked = true;
  expect(ask()).toMatchObject({ started: false, reason: 'single-target', detail: { targetCount: 0 } });
  sent.mockClear();
  const singleClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  singleAll.dispatchEvent(singleClick);
  expect(singleClick.defaultPrevented).toBe(false);
  expect(sent.mock.calls.some(([message]) => message.context?.fileTitle === '왕궁리 조사 보고서 1권.pdf')).toBe(true);
  sent.mockClear();
  singleDownload.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  expect(sent.mock.calls.some(([message]) => message.context?.fileTitle === '왕궁리 조사 보고서 1권.pdf')).toBe(true);
  singleDownload.remove();
  singleAll.remove();
  const secondRow = document.createElement('tr');
  const secondCell = document.createElement('td');
  const secondCheckbox = document.createElement('input');
  secondCheckbox.type = 'checkbox';
  secondCell.append(secondCheckbox, document.createTextNode('왕궁리 조사 보고서 2권.pdf'));
  secondRow.append(secondCell);
  table.append(secondRow);
  const contextsReply = vi.fn();
  listener!({ type: 'arch-report-eminwon-get-contexts' }, {}, contextsReply);
  expect(contextsReply).toHaveBeenCalledWith({
    contexts: expect.arrayContaining([
      expect.objectContaining({ reportTitle: '왕궁리 조사 보고서', fileTitle: '왕궁리 조사 보고서 1권.pdf' }),
      expect.objectContaining({ reportTitle: '왕궁리 조사 보고서', fileTitle: '왕궁리 조사 보고서 2권.pdf' }),
    ]),
  });
  const titleReply = vi.fn();
  listener!({ type: 'arch-report-get-title' }, {}, titleReply);
  expect(titleReply).toHaveBeenCalledWith(expect.objectContaining({ reportTitle: '왕궁리 조사 보고서' }));
  expect(ask()).toMatchObject({ started: false, reason: 'download-button-not-found' });
  const button = document.createElement('button');
  button.id = 'button_download';
  button.textContent = '다운로드';
  Object.defineProperty(button, 'offsetParent', { value: document.body });
  const hiddenButton = button.cloneNode(true) as HTMLButtonElement;
  const visibleClick = vi.fn();
  const hiddenClick = vi.fn();
  button.addEventListener('click', visibleClick);
  hiddenButton.addEventListener('click', hiddenClick);
  document.body.append(button, hiddenButton);
  const firstBox = table.querySelector('input')!;
  firstBox.checked = true;
  sent.mockClear();
  button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  expect(sent.mock.calls.some(([message]) => message.context?.fileTitle === '왕궁리 조사 보고서 1권.pdf')).toBe(true);
  firstBox.checked = false;
  sent.mockClear();
  // 같은 컨트롤의 중복 입력 억제 시간이 지난 뒤에도 선택이 없으면 첨부 정보를 보내지 않는다.
  vi.advanceTimersByTime(251);
  button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  expect(sent.mock.calls.some(([message]) => message.context?.fileTitle)).toBe(false);
  const timers = vi.spyOn(window, 'setTimeout');
  expect(ask()).toMatchObject({ started: true, targetCount: 2 });
  const expiredCallback = timers.mock.calls.find(([, delay]) => delay === 10_000)?.[0];
  expect(expiredCallback).toBeTypeOf('function');
  timers.mockRestore();
  vi.advanceTimersByTime(350);
  expect(visibleClick).toHaveBeenCalledOnce();
  expect(hiddenClick).not.toHaveBeenCalled();
  expect(ask()).toMatchObject({ started: false, reason: 'queue-already-running' });
  const context = sent.mock.calls.map(([message]) => message.context).find((item) => item?.queueOrder === '1');
  expect(context).toBeTruthy();
  const ack = (order: string | number) => {
    const callback = vi.fn();
    listener!(
      { type: 'arch-report-eminwon-queue-download-started', queueBatchId: context.queueBatchId, queueOrder: order },
      {},
      callback,
    );
    return callback.mock.calls[0]?.[0];
  };
  const wrongBatchReply = vi.fn();
  listener!(
    { type: 'arch-report-eminwon-queue-download-started', queueBatchId: 'different-batch', queueOrder: '1' },
    {},
    wrongBatchReply,
  );
  expect(wrongBatchReply).toHaveBeenCalledExactlyOnceWith({ received: false });
  const missingOrderReply = vi.fn();
  listener!(
    { type: 'arch-report-eminwon-queue-download-started', queueBatchId: context.queueBatchId },
    {},
    missingOrderReply,
  );
  expect(missingOrderReply).toHaveBeenCalledExactlyOnceWith({ received: false });
  const unrelated = document.createElement('button');
  unrelated.textContent = '도움말';
  document.body.append(unrelated);
  const unrelatedClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  unrelated.dispatchEvent(unrelatedClick);
  expect(unrelatedClick.defaultPrevented).toBe(false);
  expect(ack('wrong')).toEqual({ received: false });
  // 다운로드 시작 알림의 순번이 숫자로 와도 같은 첨부로 인식한다.
  expect(ack(1)).toEqual({ received: true });
  // 취소된 시간 제한 콜백이 늦게 호출돼도 다음 첨부를 앞당기지 않는다.
  (expiredCallback as () => void)();
  expect(sent.mock.calls.some(([message]) => message.context?.queueOrder === '2')).toBe(false);
  vi.advanceTimersByTime(1000);
  expect(sent.mock.calls.some(([message]) => message.context?.queueOrder === '2')).toBe(true);
  // 이전 시간 제한이 두 번째 첨부의 대기 상태를 완료하지 못해야 한다.
  (expiredCallback as () => void)();
  expect(ack('2')).toEqual({ received: true });
  vi.advanceTimersByTime(1000);
  expect(Array.from(table.querySelectorAll('input')).every((box) => !box.checked)).toBe(true);

  // 다운로드 시작 알림이 누락돼도 다음 파일로 진행하고 원래 선택 상태를 복구한다.
  const boxes = Array.from(table.querySelectorAll('input'));
  boxes[0]!.checked = true;
  sent.mockClear();
  expect(ask()).toMatchObject({ started: true, targetCount: 2 });
  expect(sent.mock.calls.some(([message]) => message.context?.queueOrder === '1')).toBe(true);
  vi.advanceTimersByTime(9999);
  expect(sent.mock.calls.some(([message]) => message.context?.queueOrder === '2')).toBe(false);
  vi.advanceTimersByTime(351);
  expect(sent.mock.calls.some(([message]) => message.context?.queueOrder === '2')).toBe(true);
  vi.advanceTimersByTime(10350);
  expect(boxes.map((box) => box.checked)).toEqual([true, false]);

  // 전체 다운로드 클릭도 순차 처리로 전환하고 진행 중의 중복 클릭은 막는다.
  const all = document.createElement('button');
  all.textContent = '전체 다운로드';
  document.body.append(all);
  sent.mockClear();
  // 첨부가 여러 개면 전체 다운로드 누름만으로 단일 첨부 정보를 보내지 않는다.
  all.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  expect(sent.mock.calls.some(([message]) => message.context?.fileTitle)).toBe(false);
  sent.mockClear();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  // 즉시 전파 중단을 제공하지 않는 환경에서는 일반 전파 중단을 쓴다.
  Object.defineProperty(click, 'stopImmediatePropagation', { value: undefined });
  const stopPropagation = vi.spyOn(click, 'stopPropagation');
  all.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  expect(stopPropagation).toHaveBeenCalledOnce();
  const first = sent.mock.calls.map(([message]) => message.context).find((item) => item?.queueOrder === '1');
  expect(first).toBeTruthy();
  const duplicate = new MouseEvent('click', { bubbles: true, cancelable: true });
  all.dispatchEvent(duplicate);
  expect(duplicate.defaultPrevented).toBe(true);
  const callback = vi.fn();
  listener!(
    { type: 'arch-report-eminwon-queue-download-started', queueBatchId: first.queueBatchId, queueOrder: '1' },
    {},
    callback,
  );
  expect(callback).toHaveBeenCalledWith({ received: true });
  vi.advanceTimersByTime(350);
  expect(sent.mock.calls.some(([message]) => message.context?.queueOrder === '2')).toBe(true);
  // 선택 복원 중 페이지의 change 처리기가 다시 비활성화해도 복원은 한 번만 진행한다.
  const disableDuringRestore = vi.fn(() => {
    changed({ settings: { newValue: { enabled: { report: false } } } }, 'sync');
  });
  boxes[0]!.addEventListener('change', disableDuringRestore, { once: true });
  enabled = false;
  changed({ settings: { newValue: { enabled: { report: false } } } }, 'sync');
  expect(disableDuringRestore).toHaveBeenCalledOnce();
  expect(ask()).toEqual({ started: false, reason: 'extension-disabled' });
  const disabledContexts = vi.fn();
  listener!({ type: 'arch-report-eminwon-get-contexts' }, {}, disabledContexts);
  expect(disabledContexts).toHaveBeenCalledWith({ contexts: [] });
  const clicksBeforeDisable = visibleClick.mock.calls.length;
  expect(boxes.map((box) => box.checked)).toEqual([true, false]);

  // 중단 직후 다시 켜도 이전 대기열의 예약 클릭이 새 대기열에 섞이지 않는다.
  enabled = true;
  changed({ settings: { newValue: { enabled: { report: true } } } }, 'sync');
  sent.mockClear();
  expect(ask()).toMatchObject({ started: true, targetCount: 2 });
  const restarted = sent.mock.calls.map(([message]) => message.context).find((item) => item?.queueOrder === '1');
  expect(restarted).toBeTruthy();
  vi.advanceTimersByTime(350);
  expect(visibleClick).toHaveBeenCalledTimes(clicksBeforeDisable + 1);
  const restartedAck = (order: string) => {
    const reply = vi.fn();
    listener!(
      { type: 'arch-report-eminwon-queue-download-started', queueBatchId: restarted.queueBatchId, queueOrder: order },
      {},
      reply,
    );
    expect(reply).toHaveBeenCalledWith({ received: true });
  };
  restartedAck('1');
  vi.advanceTimersByTime(700);
  expect(visibleClick).toHaveBeenCalledTimes(clicksBeforeDisable + 2);
  restartedAck('2');
  vi.advanceTimersByTime(30_000);
  expect(visibleClick).toHaveBeenCalledTimes(clicksBeforeDisable + 2);
  expect(boxes.map((box) => box.checked)).toEqual([true, false]);

  // 시작 알림을 받은 뒤 다음 파일 대기 중에 껐다 켜는 경우도 이전 진행 콜백을 무시한다.
  sent.mockClear();
  expect(ask()).toMatchObject({ started: true, targetCount: 2 });
  const interrupted = sent.mock.calls.map(([message]) => message.context).find((item) => item?.queueOrder === '1');
  vi.advanceTimersByTime(350);
  listener!(
    { type: 'arch-report-eminwon-queue-download-started', queueBatchId: interrupted.queueBatchId, queueOrder: '1' },
    {},
    vi.fn(),
  );
  enabled = false;
  changed({ settings: { newValue: { enabled: { report: false } } } }, 'sync');
  enabled = true;
  changed({ settings: { newValue: { enabled: { report: true } } } }, 'sync');
  sent.mockClear();
  const beforeRestart = visibleClick.mock.calls.length;
  expect(ask()).toMatchObject({ started: true, targetCount: 2 });
  const final = sent.mock.calls.map(([message]) => message.context).find((item) => item?.queueOrder === '1');
  vi.advanceTimersByTime(350);
  expect(visibleClick).toHaveBeenCalledTimes(beforeRestart + 1);
  const finalAck = (order: string) =>
    listener!(
      { type: 'arch-report-eminwon-queue-download-started', queueBatchId: final.queueBatchId, queueOrder: order },
      {},
      vi.fn(),
    );
  finalAck('1');
  vi.advanceTimersByTime(700);
  finalAck('2');
  vi.advanceTimersByTime(30_000);
  expect(visibleClick).toHaveBeenCalledTimes(beforeRestart + 2);
  expect(boxes.map((box) => box.checked)).toEqual([true, false]);
});
