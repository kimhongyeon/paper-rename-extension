import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('일시적인 메시지 전송 오류 뒤 다음 초기화에서 보고서 페이지를 다시 알린다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.cihc.or.kr/report/1');
  document.head.replaceChildren();
  document.body.replaceChildren();
  const sendMessage = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('temporary failure');
    })
    .mockImplementation((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener() {} } } });
  startReportContent();
  vi.advanceTimersByTime(5000);
  expect(
    sendMessage.mock.calls.filter(([message]) => message.type === REPORT_MESSAGES.PAGE_READY).length,
  ).toBeGreaterThan(1);
});

it('메시지 응답 전에 런타임이 사라져도 늦은 콜백이 예외를 내지 않는다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.cihc.or.kr/report/1');
  document.head.replaceChildren();
  document.body.replaceChildren();
  let finish!: (response: unknown) => void;
  const sendMessage = vi.fn((_message: unknown, callback: (response: unknown) => void) => {
    finish = callback;
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage, onMessage: { addListener() {} } } });
  startReportContent();
  vi.advanceTimersByTime(0);
  expect(finish).toBeTypeOf('function');
  vi.stubGlobal('chrome', undefined);
  expect(() => finish(undefined)).not.toThrow();
});
