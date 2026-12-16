import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  { contexts: null, expected: 0 },
  { contexts: [], expected: 0 },
  { contexts: [null, 'invalid'], expected: 0 },
  {
    contexts: [null, { reportTitle: '왕궁리 보고서', fileTitle: '보고서.pdf' }],
    expected: 1,
    page: 'https://upload.example.org/view',
  },
  {
    contexts: [
      {
        reportTitle: '왕궁리 보고서',
        fileTitle: '보고서.pdf',
        pageUrl: 'https://www.e-minwon.go.kr/report/1',
        source: 'untrusted',
      },
    ],
    expected: 1,
    page: 'https://www.e-minwon.go.kr/report/1',
  },
])('프레임 간 보고서 정보에서 유효한 항목만 수용한다: $contexts', ({ contexts, expected, page }) => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://upload.example.org/view');
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.stubGlobal('parent', {});
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  const sendMessage = vi.fn((message: { type: string }, callback?: (value?: unknown) => void) => {
    callback?.(message.type === REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST ? { contexts } : undefined);
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startReportContent();
  document.dispatchEvent(new Event('DOMContentLoaded'));
  const reply = vi.fn();
  listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply);
  const result = reply.mock.calls[0]?.[0] as { contexts: { reportTitle?: string }[] };
  expect(result.contexts).toHaveLength(expected);
  if (expected)
    expect(result.contexts[0]).toMatchObject({ reportTitle: '왕궁리 보고서', pageUrl: page, source: 'e-minwon' });
});

it('수집을 끈 뒤 도착한 프레임 응답은 다시 켜도 사용하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://upload.example.org/view');
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.stubGlobal('parent', {});
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  let changed!: (changes: Record<string, unknown>, area: string) => void;
  let enabled = true;
  const replies: Array<(value?: unknown) => void> = [];
  const sendMessage = vi.fn((message: { type: string }, callback?: (value?: unknown) => void) => {
    if (message.type === REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST && callback) replies.push(callback);
    else callback?.();
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { report: enabled } } }),
      },
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
    },
  });
  startReportContent();
  expect(replies).toHaveLength(1);
  enabled = false;
  changed({ settings: { newValue: {} } }, 'sync');
  replies[0]!({ contexts: [{ reportTitle: '늦은 보고서', fileTitle: '보고서.pdf' }] });
  enabled = true;
  changed({ settings: { newValue: {} } }, 'sync');
  vi.advanceTimersByTime(0);
  const reply = vi.fn();
  listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply);
  expect(reply).toHaveBeenCalledWith({ contexts: [] });
  expect(replies).toHaveLength(2);
  enabled = false;
  changed({ settings: { newValue: {} } }, 'sync');
  enabled = true;
  changed({ settings: { newValue: {} } }, 'sync');
  vi.advanceTimersByTime(0);
  replies[1]!({ contexts: [{ reportTitle: '이전 요청 보고서', fileTitle: '보고서.pdf' }] });
  listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply);
  expect(reply).toHaveBeenLastCalledWith({ contexts: [] });
  expect(replies).toHaveLength(3);
  replies[2]!({ contexts: [{ reportTitle: '현재 보고서', fileTitle: '현재.pdf' }] });
  listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply);
  expect(reply).toHaveBeenLastCalledWith({ contexts: [expect.objectContaining({ reportTitle: '현재 보고서' })] });
});

it('메시지 전송 기능이 없는 프레임에서도 빈 보고서 응답을 안전하게 반환한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://upload.example.org/view');
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.stubGlobal('parent', {});
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: (fn: Listener) => (listener = fn) } } });
  expect(() => startReportContent()).not.toThrow();
  vi.advanceTimersByTime(5000);
  const reply = vi.fn();
  listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply);
  expect(reply).toHaveBeenCalledWith({ contexts: [] });
});

it('프레임 보고서 정보에 순환 참조가 있어도 팝업에는 빈 목록으로 안전하게 응답한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://upload.example.org/view');
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.stubGlobal('parent', {});
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  const context: Record<string, unknown> = { reportTitle: '왕궁리 보고서', fileTitle: '보고서.pdf' };
  context.self = context;
  const sendMessage = vi.fn((message: { type: string }, callback?: (value?: unknown) => void) => {
    callback?.(message.type === REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST ? { contexts: [context] } : undefined);
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startReportContent();
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: REPORT_MESSAGES.PAGE_READY, source: 'e-minwon' }),
    expect.any(Function),
  );
  const reply = vi.fn();
  expect(() => listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply)).not.toThrow();
  expect(reply).toHaveBeenCalledExactlyOnceWith({ contexts: [] });
});
