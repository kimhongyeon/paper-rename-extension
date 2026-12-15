import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('보고서 정보와 다운로드를 전달하고 기능을 끄면 수집을 멈춘 뒤 다시 켤 수 있다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.cihc.or.kr/report/view/1',
  );
  document.head.replaceChildren();
  const parsed = new DOMParser().parseFromString(
    `<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr><tr><th>발행일</th><td>2024-03-01</td></tr></table>
     <a id="download" data-url="https://www.cihc.or.kr/files/report.pdf">보고서 다운로드</a>`,
    'text/html',
  );
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let messageListener: Listener | undefined;
  let changed: ((changes: Record<string, unknown>, area: string) => void) | undefined;
  let enabled = true;
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test',
      sendMessage,
      onMessage: { addListener: (listener: Listener) => (messageListener = listener) },
    },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { report: enabled } } }),
      },
      onChanged: { addListener: (listener: typeof changed) => (changed = listener) },
    },
  });
  startReportContent();
  vi.advanceTimersByTime(1000);
  const messages = () =>
    sendMessage.mock.calls.map((call) => call[0] as { type: string; metadata?: unknown; context?: unknown });
  expect(messages()).toContainEqual(expect.objectContaining({ type: REPORT_MESSAGES.PAGE_READY }));
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
      metadata: expect.objectContaining({
        reportTitle: '왕궁리 발굴조사 보고서',
        year: '2024',
        agency: '충남역사문화연구원',
      }),
    }),
  );
  const response = vi.fn();
  messageListener!({ type: REPORT_MESSAGES.GET_REPORT_TITLE }, {}, response);
  expect(response).toHaveBeenCalledWith({ reportTitle: '왕궁리 발굴조사 보고서' });
  const queueReply = vi.fn();
  messageListener!({ type: REPORT_MESSAGES.START_EMINWON_QUEUE }, {}, queueReply);
  expect(queueReply).toHaveBeenCalledWith(expect.objectContaining({ started: false, reason: 'not-eminwon-frame' }));
  sendMessage.mockClear();
  const link = document.querySelector('#download')!;
  link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(messages().filter((message) => message.type === REPORT_MESSAGES.DOWNLOAD_CONTEXT)).toEqual([]);
  link.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(messages().filter((message) => message.type === REPORT_MESSAGES.DOWNLOAD_CONTEXT)).toEqual([
    expect.objectContaining({
      context: expect.objectContaining({
        reportTitle: '왕궁리 발굴조사 보고서',
        downloadUrl: 'https://www.cihc.or.kr/files/report.pdf',
      }),
    }),
  ]);
  enabled = false;
  changed!({ settings: { newValue: { enabled: { report: false } } } }, 'sync');
  const disabledQueueReply = vi.fn();
  messageListener!({ type: REPORT_MESSAGES.START_EMINWON_QUEUE }, {}, disabledQueueReply);
  expect(disabledQueueReply).toHaveBeenCalledWith({ started: false, reason: 'extension-disabled' });
  const disabledContextsReply = vi.fn();
  messageListener!({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, disabledContextsReply);
  expect(disabledContextsReply).toHaveBeenCalledWith({ contexts: [] });
  sendMessage.mockClear();
  vi.advanceTimersByTime(300);
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(sendMessage).not.toHaveBeenCalled();
  enabled = true;
  changed!({ settings: { newValue: { enabled: { report: true } } } }, 'sync');
  vi.advanceTimersByTime(0);
  expect(messages()).toContainEqual(expect.objectContaining({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED }));
});
