import { afterEach, expect, it, vi } from 'vitest';
import { createEminwonZip, type EminwonZipState, ZIP_REMOVE_RETRY_DELAYS_MS } from './eminwon-zip';
const source = 'e-minwon',
  pageUrl = 'https://e-minwon.go.kr/report';
const zip = { id: 7, tabId: 4, filename: 'report.zip', referrer: pageUrl };
const frame = { source, pageUrl, capturedAt: 1 };
const blank = { source: '', pageUrl: '', capturedAt: 1 };
function setup() {
  const state: EminwonZipState = { pendingContexts: [], zipDownloadStates: {}, tabSources: {} };
  const warn = vi.fn(),
    enabled = vi.fn(() => true);
  const queue = createEminwonZip(state, {
    eminwonHost: 'e-minwon.go.kr',
    eminwonSource: source,
    startQueueType: 'start',
    queueDownloadStartedType: 'next',
    isEnabled: enabled,
    debugWarn: warn,
    cleanupContexts: vi.fn(),
  });
  const send = vi.fn();
  const cancel = vi.fn((_id: number, done: () => void) => done());
  const removeFile = vi.fn((_id: number, done: () => void) => done());
  const erase = vi.fn((_query: unknown, done: () => void) => done());
  vi.stubGlobal('chrome', { tabs: { sendMessage: send }, downloads: { cancel, removeFile, erase } });
  return { queue, state, send, cancel, removeFile, erase, warn, enabled };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('탭·프레임 증거와 다른 탭에서 온 처리 대상을 구분한다', () => {
  const { queue, state, enabled, send } = setup();
  expect(queue.eminwonFrameIds(4)).toEqual([]);
  for (const id of [-1, undefined, 5]) expect(queue.hasEminwonTabEvidence(id)).toBe(false);
  state.tabSources[4] = { ...blank, frames: { 1: blank, 2: frame, 3: { ...blank, pageUrl }, '-1': frame } };
  expect(queue.eminwonFrameIds(4)).toEqual([2, 3]);
  expect(queue.hasEminwonTabEvidence(4)).toBe(true);
  state.tabSources[5] = { ...blank, pageUrl, frames: {} };
  expect(queue.hasEminwonTabEvidence(5)).toBe(true);
  expect(queue.isLikelyEminwonDownload({ tabId: 5 })).toBe(true);
  state.pendingContexts.push({ tabId: 4, context: blank }, { tabId: 4, context: frame });
  expect(queue.isLikelyEminwonDownload({ tabId: 4 })).toBe(true);
  for (const item of [null, {}, { tabId: -1 }, { tabId: 6 }]) expect(queue.isLikelyEminwonDownload(item)).toBe(false);
  expect(queue.maybeCancelEminwonZip({ filename: 'normal.zip' })).toBe(false);
  expect(queue.maybeCancelEminwonZip({ filename: 'normal.pdf' })).toBe(false);
  enabled.mockReturnValue(false);
  expect(queue.maybeCancelEminwonZip(zip)).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
it('순차 다운로드가 시작되기 전에는 ZIP을 건드리지 않고 응답 순서와 무관하게 한 번만 취소한다', async () => {
  vi.useFakeTimers();
  const { queue, state, send, cancel, removeFile, erase } = setup();
  state.tabSources[4] = { ...frame, frames: { 1: frame, 2: frame, 3: frame } };
  expect(queue.maybeCancelEminwonZip(zip)).toBe(true);
  expect(send).toHaveBeenCalledTimes(3);
  const done = vi.fn();
  queue.requestEminwonQueue(zip, done);
  expect(done).toHaveBeenCalledWith(false, { reason: 'queue-request-already-pending' });
  send.mock.calls[0]![3](null);
  expect(cancel).not.toHaveBeenCalled();
  send.mock.calls[1]![3]({ started: true });
  send.mock.calls[2]![3]({ started: true });
  expect(cancel).toHaveBeenCalledExactlyOnceWith(7, expect.any(Function));
  await vi.runAllTimersAsync();
  expect(removeFile).toHaveBeenCalledTimes(ZIP_REMOVE_RETRY_DELAYS_MS.length);
  expect(erase).toHaveBeenCalledWith({ id: 7 }, expect.any(Function));
  expect(queue.zipState(7).removeAttempts).toBe(3);
  queue.cancelEminwonZip(zip);
  await vi.runAllTimersAsync();
  expect(cancel).toHaveBeenCalledOnce();
  expect(queue.zipState(7).removeAttempts).toBe(6);
});
it('프레임이 없으면 탭 전체에 요청하고 전송 예외·무응답 뒤 재시도할 수 있다', () => {
  const { queue, send, cancel, warn } = setup();
  const done = vi.fn();
  send.mockImplementationOnce(() => {
    throw new Error('closed');
  });
  queue.requestEminwonQueue(zip, done);
  expect(done).toHaveBeenCalledWith(false, { reason: 'message-failed', message: 'closed', frameId: null });
  expect(queue.zipState(7).queueRequested).toBe(false);
  queue.requestEminwonQueue(zip, done);
  expect(send.mock.calls[1]![2]).toEqual({});
  send.mock.calls[1]![3](null);
  expect(done).toHaveBeenLastCalledWith(false, { reason: 'queue-not-started', frameId: null });
  queue.cancelEminwonZip(zip);
  send.mock.calls[2]![3]({ started: false, reason: 'no-files' });
  expect(cancel).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalled();
});
it('전송할 탭이나 다운로드 API가 없을 때는 양쪽 작업을 모두 보류한다', () => {
  vi.useFakeTimers();
  const { queue } = setup();
  vi.stubGlobal('chrome', undefined);
  queue.requestEminwonQueue(null);
  const done = vi.fn();
  for (const item of [{}, { tabId: -1 }, zip]) queue.requestEminwonQueue(item, done);
  expect(done).toHaveBeenCalledTimes(3);
  expect(done).toHaveBeenCalledWith(false, { reason: 'queue-message-unavailable' });
  queue.scheduleZipRemoval(null);
  queue.removeZipArtifact(null);
  queue.removeZipArtifact(7);
  queue.cancelEminwonZip({});
  queue.cancelEminwonZip(null);
  expect(vi.getTimerCount()).toBe(0);
});
it('프레임 오류 이후 다른 프레임의 성공을 기다리고 취소 API가 없어도 정리를 예약한다', () => {
  vi.useFakeTimers();
  const { queue, send, state } = setup();
  state.tabSources[4] = { ...frame, frames: { 1: frame, 2: frame } };
  vi.stubGlobal('chrome', { tabs: { sendMessage: send }, downloads: {} });
  send.mockImplementationOnce(() => {
    throw new Error('closed');
  });
  queue.cancelEminwonZip(zip);
  expect(queue.zipState(7).queueRequested).toBe(true);
  send.mock.calls[1]![3]({ started: true });
  vi.runAllTimers();
  expect(queue.zipState(7).removeAttempts).toBe(3);
});
it('다운로드 시작 알림은 큐 식별자와 올바른 탭이 있어야 보낸다', () => {
  const { queue, send } = setup();
  const entry = { context: { ...frame, queueBatchId: 'batch' }, tabId: 4 };
  const notify = queue.notifyEminwonQueueDownloadStarted;
  expect(notify(null, zip, '')).toBe(false);
  expect(notify({ ...entry, tabId: -1 }, zip, '')).toBe(false);
  expect(notify(entry, null, '')).toBe(true);
  expect(send.mock.calls[0]![1]).toMatchObject({
    type: 'next',
    queueBatchId: 'batch',
    queueOrder: '',
    queueTargetIndex: '',
    filename: '',
  });
  send.mock.calls[0]![3](null);
  vi.stubGlobal('chrome', {});
  expect(notify(entry, zip, 'a.pdf')).toBe(false);
});
