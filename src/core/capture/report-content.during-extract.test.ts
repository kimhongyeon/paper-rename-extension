import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('보고서 내용을 읽는 도중 메시지 기능이 사라지면 전송을 건너뛰고 복구 후 다시 수집한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.cihc.or.kr/report/view/1',
  );
  document.head.replaceChildren();
  const page = new DOMParser().parseFromString(
    '<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr></table>',
    'text/html',
  );
  document.body.replaceChildren(...Array.from(page.body.childNodes, (node) => document.importNode(node, true)));
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  const runtime = { sendMessage: sendMessage as typeof sendMessage | undefined, onMessage: { addListener() {} } };
  vi.stubGlobal('chrome', { runtime });
  let disconnected = false;
  Object.defineProperty(document.body, 'innerText', {
    configurable: true,
    get() {
      if (!disconnected) {
        disconnected = true;
        runtime.sendMessage = undefined;
      }
      return '왕궁리 발굴조사 보고서';
    },
  });
  try {
    expect(() => {
      startReportContent();
      vi.advanceTimersByTime(0);
    }).not.toThrow();
    expect(disconnected).toBe(true);
    expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
      expect.objectContaining({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED }),
    );
    runtime.sendMessage = sendMessage;
    vi.advanceTimersByTime(1000);
    expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
      expect.objectContaining({
        type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
        metadata: expect.objectContaining({ reportTitle: '왕궁리 발굴조사 보고서' }),
      }),
    );
  } finally {
    delete (document.body as unknown as { innerText?: string }).innerText;
  }
});
