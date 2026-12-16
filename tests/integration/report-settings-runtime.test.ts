import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from '../../src/core/capture/report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('꺼진 보고서 기능을 켜면 페이지를 다시 초기화하고 다른 프레임의 순차 다운로드는 거부한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.heritage.go.kr/heri/report/view.do?id=1',
  );
  const heading = document.createElement('h1');
  heading.textContent = '경주 월성 발굴조사 보고서';
  const button = document.createElement('button');
  button.textContent = '다운로드';
  document.body.replaceChildren(heading, button);
  let enabled = false;
  let changed: ((changes: Record<string, unknown>, area: string) => void) | undefined;
  let listener: ((message: unknown, sender: unknown, callback: (result: unknown) => void) => void) | undefined;
  const sendMessage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test-id',
      sendMessage,
      onMessage: {
        addListener: (fn: typeof listener) => {
          listener = fn;
        },
      },
    },
    storage: {
      sync: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          callback({ settings: { enabled: { report: enabled } } }),
      },
      onChanged: {
        addListener: (fn: typeof changed) => {
          changed = fn;
        },
      },
    },
  });
  startReportContent();
  const ask = () => {
    const callback = vi.fn();
    listener!({ type: 'arch-report-start-eminwon-download-queue' }, {}, callback);
    return callback.mock.calls[0]?.[0];
  };
  expect(ask()).toMatchObject({ started: false, reason: 'extension-disabled' });
  expect(sendMessage).not.toHaveBeenCalled();
  enabled = true;
  changed!({ settings: { newValue: {} } }, 'local');
  vi.advanceTimersByTime(0);
  expect(sendMessage).not.toHaveBeenCalled();
  changed!({ settings: { newValue: {} } }, 'sync');
  vi.advanceTimersByTime(0);
  expect(sendMessage).toHaveBeenCalled();
  expect(ask()).toMatchObject({ started: false, reason: 'not-eminwon-frame' });
});
