import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('문서 로딩 중에는 기다렸다가 DOM 준비 후 보고서 정보를 수집한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.cihc.or.kr/report/1');
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
  const parsed = new DOMParser().parseFromString(
    '<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr></table>',
    'text/html',
  );
  document.head.replaceChildren();
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  let enabled = true;
  let changed!: (changes: Record<string, unknown>, area: string) => void;
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, onMessage: { addListener() {} } },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { report: enabled } } }),
      },
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
    },
  });
  startReportContent();
  expect(sendMessage).not.toHaveBeenCalled();
  enabled = false;
  changed({ settings: { newValue: {} } }, 'sync');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  expect(sendMessage).not.toHaveBeenCalled();
  enabled = true;
  changed({ settings: { newValue: {} } }, 'sync');
  vi.advanceTimersByTime(0);
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
      metadata: expect.objectContaining({ reportTitle: '왕궁리 발굴조사 보고서' }),
    }),
    expect.any(Function),
  );
});

it('페이지 준비 알림 중 보고서 기능이 꺼지면 나머지 초기 수집을 하지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.cihc.or.kr/report/1');
  const parsed = new DOMParser().parseFromString(
    '<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr></table><a href="/report.pdf">보고서 다운로드</a>',
    'text/html',
  );
  document.head.replaceChildren();
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  let enabled = true;
  let changed!: (changes: Record<string, unknown>, area: string) => void;
  const sendMessage = vi.fn((message: { type: string }, callback?: () => void) => {
    if (message.type === REPORT_MESSAGES.PAGE_READY) {
      enabled = false;
      changed({ settings: { newValue: {} } }, 'sync');
    }
    callback?.();
  });
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, onMessage: { addListener() {} } },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { report: enabled } } }),
      },
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
    },
  });
  startReportContent();
  vi.advanceTimersByTime(5000);
  expect(sendMessage).toHaveBeenCalledOnce();
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: REPORT_MESSAGES.PAGE_READY }),
    expect.any(Function),
  );
});
