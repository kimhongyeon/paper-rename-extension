import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('e-minwon 첨부 프레임의 키보드 다운로드도 선택한 파일 정보를 보낸다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=1',
  );
  document.head.replaceChildren();
  const page = new DOMParser().parseFromString(
    `<table><tr><td><input type="checkbox" checked>왕궁리 조사 보고서 1권.pdf</td></tr>
    <tr><td><input type="checkbox">왕궁리 조사 보고서 2권.pdf</td></tr></table>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(page.body.childNodes, (node) => document.importNode(node, true)));
  const frame = document.createElement('iframe');
  const child = new DOMParser().parseFromString(
    '<input id="chk_file_1" type="checkbox" checked><input id="chk_file_2" type="checkbox">' +
      '<button id="button_download">다운로드</button>',
    'text/html',
  );
  Object.defineProperty(child, 'defaultView', { value: window });
  Object.defineProperty(frame, 'contentWindow', { value: window });
  Object.defineProperty(frame, 'contentDocument', { value: child });
  // 접근이 차단된 이웃 프레임이 있어도 읽을 수 있는 첨부 프레임은 처리해야 한다.
  const inaccessible = document.createElement('iframe');
  Object.defineProperty(inaccessible, 'contentWindow', { value: window });
  Object.defineProperty(inaccessible, 'contentDocument', {
    get() {
      throw new DOMException('Blocked a cross-origin frame', 'SecurityError');
    },
  });
  // 연결이 끊긴 문서는 수신기를 설치하지 않고 정상 프레임만 처리한다.
  const detachedDocument = new DOMParser().parseFromString(
    '<button id="button_download">다운로드</button>',
    'text/html',
  );
  Object.defineProperty(detachedDocument, 'defaultView', { value: null });
  const detachedListener = vi.spyOn(detachedDocument, 'addEventListener');
  const detached = document.createElement('iframe');
  // contentDocument가 비어 있더라도 접근 가능한 contentWindow.document를 확인한다.
  const fallbackDocument = vi.fn(() => detachedDocument);
  Object.defineProperty(detached, 'contentWindow', {
    value: {
      get document() {
        return fallbackDocument();
      },
    },
  });
  Object.defineProperty(detached, 'contentDocument', { value: null });
  const query = document.querySelectorAll.bind(document);
  vi.spyOn(document, 'querySelectorAll').mockImplementation(((selector: string) =>
    selector === 'iframe, frame'
      ? [inaccessible, detached, frame]
      : query(selector)) as typeof document.querySelectorAll);
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
    storage: {
      sync: { get: (_keys: unknown, callback: (value: unknown) => void) => callback({}) },
      onChanged: { addListener() {} },
    },
  });
  startReportContent();
  document.dispatchEvent(new Event('DOMContentLoaded'));
  vi.advanceTimersByTime(0);
  expect(fallbackDocument).toHaveBeenCalled();
  expect(detachedListener).not.toHaveBeenCalled();
  sendMessage.mockClear();
  const button = child.querySelector('button')!;
  button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(sendMessage).not.toHaveBeenCalled();
  button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: REPORT_MESSAGES.DOWNLOAD_CONTEXT,
      context: expect.objectContaining({ fileTitle: '왕궁리 조사 보고서 1권.pdf' }),
    }),
    expect.any(Function),
  );

  const checkboxes = Array.from(child.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  checkboxes[1]!.checked = true;
  sendMessage.mockClear();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  button.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  const first = sendMessage.mock.calls
    .map(([message]) => message as { context?: { queueBatchId?: string; queueOrder?: string; fileTitle?: string } })
    .find((message) => message.context?.queueOrder === '1')?.context;
  expect(first?.fileTitle).toBe('왕궁리 조사 보고서 1권.pdf');
  expect(checkboxes.map((box) => box.checked)).toEqual([true, false]);
  const duplicate = new MouseEvent('click', { bubbles: true, cancelable: true });
  button.dispatchEvent(duplicate);
  expect(duplicate.defaultPrevented).toBe(true);
  listener(
    { type: REPORT_MESSAGES.EMINWON_QUEUE_DOWNLOAD_STARTED, queueBatchId: first?.queueBatchId, queueOrder: '1' },
    {},
    vi.fn(),
  );
  vi.advanceTimersByTime(350);
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      context: expect.objectContaining({ queueOrder: '2', fileTitle: '왕궁리 조사 보고서 2권.pdf' }),
    }),
    expect.any(Function),
  );
  listener(
    { type: REPORT_MESSAGES.EMINWON_QUEUE_DOWNLOAD_STARTED, queueBatchId: first?.queueBatchId, queueOrder: '2' },
    {},
    vi.fn(),
  );
  vi.advanceTimersByTime(350);
  expect(checkboxes.map((box) => box.checked)).toEqual([true, true]);
});
