import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

it('e-minwon 보고서 iframe을 담은 바깥 페이지는 팝업 제목 요청에 대신 응답하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.khs.go.kr/report');
  const heading = document.createElement('h1');
  heading.textContent = '국가유산청 보고서 안내';
  const iframe = document.createElement('iframe');
  iframe.setAttribute('src', 'https://www.e-minwon.go.kr/ge/ee/getListEcexmRptp.do');
  document.head.replaceChildren();
  document.body.replaceChildren(heading);
  const query = document.querySelector.bind(document);
  vi.spyOn(document, 'querySelector').mockImplementation(((selector: string) =>
    selector === 'iframe[src*="e-minwon.go.kr/ge/ee/getListEcexmRptp.do"]'
      ? iframe
      : query(selector)) as typeof document.querySelector);
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startReportContent();
  vi.advanceTimersByTime(5000);
  const reply = vi.fn();
  listener({ type: REPORT_MESSAGES.GET_REPORT_TITLE }, {}, reply);
  expect(reply).not.toHaveBeenCalled();
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED }),
  );
});

it('확장 런타임 연결이 사라져도 보고서 다운로드 클릭은 사이트에 전달한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.cihc.or.kr/report/view/1',
  );
  document.head.replaceChildren();
  const heading = document.createElement('h1');
  heading.textContent = '왕궁리 발굴조사 보고서';
  const link = document.createElement('a');
  link.dataset.url = 'https://www.cihc.or.kr/files/report.pdf';
  link.textContent = '보고서 다운로드';
  document.body.replaceChildren(heading, link);
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const runtime = {
    id: 'test',
    sendMessage: sendMessage as typeof sendMessage | undefined,
    onMessage: { addListener() {} },
  };
  vi.stubGlobal('chrome', { runtime });
  startReportContent();
  vi.advanceTimersByTime(1000);
  sendMessage.mockClear();
  runtime.sendMessage = undefined;
  const siteClick = vi.fn();
  link.addEventListener('click', siteClick);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  expect(() => link.dispatchEvent(event)).not.toThrow();
  expect(event.defaultPrevented).toBe(false);
  expect(siteClick).toHaveBeenCalledOnce();
  expect(sendMessage).not.toHaveBeenCalled();
});

it('첨부 정보를 해석할 수 없는 다운로드 버튼은 가로채거나 보고서 서지를 보내지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://unknown-report.example.org/article',
  );
  document.head.replaceChildren();
  const link = document.createElement('button');
  link.setAttribute('onclick', 'downloadFile()');
  link.textContent = '다운로드';
  document.body.replaceChildren(link);
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'test', sendMessage, onMessage: { addListener() {} } } });
  startReportContent();
  vi.advanceTimersByTime(5000);
  const nativeClick = vi.fn();
  link.addEventListener('click', nativeClick);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  link.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(nativeClick).toHaveBeenCalledOnce();
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: REPORT_MESSAGES.DOWNLOAD_CONTEXT }),
  );
});
