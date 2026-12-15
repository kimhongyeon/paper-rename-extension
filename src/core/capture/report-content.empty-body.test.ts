import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('페이지 본문이 아직 없을 때 초기화가 재시도돼도 빈 보고서 정보를 보내지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.cihc.or.kr/report/view/1',
  );
  document.head.replaceChildren();
  const body = document.body;
  body.remove();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage, onMessage: { addListener() {} } },
  });
  try {
    expect(() => {
      startReportContent();
      vi.advanceTimersByTime(5000);
    }).not.toThrow();
    expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
      expect.objectContaining({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED }),
    );
  } finally {
    document.documentElement.append(body);
  }
});

