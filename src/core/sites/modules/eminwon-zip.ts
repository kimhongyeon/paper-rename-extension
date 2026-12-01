// e-minwon의 "선택 파일 ZIP으로 받기"를 취소하고 파일을 하나씩 받게 한다 (PLAN.md 8.1, 2.18).
// src/legacy/report/background-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// ZIP이 오면 그 탭의 e-minwon 프레임에 순차 다운로드를 요청하고, 시작되면 ZIP을 취소하고 지운다.
// 상태(탭 출처, ZIP 상태, 수집한 컨텍스트)는 팩토리 인스턴스가 넘긴다. chrome·setTimeout은 부를 때의 전역을 쓴다.
import { reportDownloadValues, type ReportEntry, type ReportItemLike } from '../../match/report-match';

export const ZIP_REMOVE_RETRY_DELAYS_MS = [0, 500, 2000];

export interface FrameSource {
  source: string;
  pageUrl: string;
  capturedAt: number;
}

export interface TabSource extends FrameSource {
  frames: Record<string, FrameSource>;
}

export interface ZipState {
  createdAt: number;
  cancelRequested: boolean;
  queueRequested: boolean;
  queueStarted: boolean;
  removeAttempts: number;
}

export interface EminwonZipState {
  pendingContexts: ReportEntry[];
  tabSources: Record<string, TabSource>;
  zipDownloadStates: Record<string, ZipState>;
}

export interface ZipItemLike extends ReportItemLike {
  id?: number;
  mime?: string;
}

export interface EminwonZipDeps {
  eminwonHost: string;
  eminwonSource: string;
  startQueueType: string;
  queueDownloadStartedType: string;
  /** 보고서 기능이 켜져 있는가 */
  isEnabled(): boolean;
  /** 오래된 컨텍스트·탭 출처·ZIP 상태를 정리한다 */
  cleanupContexts(now: number): void;
  debugWarn(message: string, detail?: unknown): void;
}

type QueueResponse = {
  started?: boolean;
  reason?: string;
  detail?: unknown;
  frameId?: number | null;
  message?: string;
};
type SendCallback = (
  error: { message?: string } | null,
  response: QueueResponse | null,
  frameId: number | null | undefined,
) => void;

interface ChromeLike {
  runtime?: { lastError?: { message?: string } };
  tabs?: {
    sendMessage?(
      tabId: number,
      message: unknown,
      options: { frameId?: number },
      callback: (response: unknown) => void,
    ): void;
  };
  downloads?: {
    cancel?(id: number, callback: () => void): void;
    removeFile?(id: number, callback: () => void): void;
    erase?(query: { id: number }, callback: () => void): void;
  };
}

function chromeApi(): ChromeLike | null {
  return (globalThis as { chrome?: ChromeLike }).chrome ?? null;
}

function consumeLastError(): { message?: string } | null {
  const api = chromeApi();
  return (api && api.runtime ? api.runtime.lastError : null) ?? null;
}

function canSendTabMessage(): boolean {
  const api = chromeApi();
  return Boolean(api && api.tabs && api.tabs.sendMessage);
}

export function isZipDownload(item: ZipItemLike | null | undefined): boolean {
  return (
    reportDownloadValues(item).some((value) => /\.zip(?:[?#].*)?$/i.test(value)) ||
    /zip/i.test(String((item && item.mime) || ''))
  );
}

export function createEminwonZip(state: EminwonZipState, deps: EminwonZipDeps) {
  const EMINWON_HOST = deps.eminwonHost;
  const EMINWON_SOURCE = deps.eminwonSource;

  function hasEminwonUrl(item: ReportItemLike | null | undefined): boolean {
    return reportDownloadValues(item).some((value) => value.includes(EMINWON_HOST));
  }

  function tabSource(tabId: unknown): TabSource | null {
    deps.cleanupContexts(Date.now());
    return state.tabSources[String(tabId)] || null;
  }

  function eminwonFrameIds(tabId: unknown): number[] {
    const source = tabSource(tabId);
    if (!source || !source.frames) {
      return [];
    }
    return Object.entries(source.frames)
      .filter(
        ([, frame]) => frame && (frame.source === EMINWON_SOURCE || String(frame.pageUrl || '').includes(EMINWON_HOST)),
      )
      .map(([frameId]) => Number(frameId))
      .filter((frameId) => Number.isInteger(frameId) && frameId >= 0);
  }

  function hasEminwonTabEvidence(tabId: unknown): boolean {
    if (!Number.isInteger(tabId) || (tabId as number) < 0) {
      return false;
    }
    const entry = state.tabSources[String(tabId)];
    if (!entry) {
      return false;
    }
    if (entry.source === EMINWON_SOURCE || String(entry.pageUrl || '').includes(EMINWON_HOST)) {
      return true;
    }
    return eminwonFrameIds(tabId).length > 0;
  }

  function isLikelyEminwonDownload(item: ZipItemLike | null | undefined): boolean {
    if (hasEminwonUrl(item)) {
      return true;
    }

    const source = item && Number.isInteger(item.tabId) ? tabSource(item.tabId) : null;
    if (source && (source.source === EMINWON_SOURCE || String(source.pageUrl || '').includes(EMINWON_HOST))) {
      return true;
    }

    return state.pendingContexts.some(
      (entry) =>
        entry.context &&
        entry.context.source === EMINWON_SOURCE &&
        item &&
        (item.tabId as number) >= 0 &&
        entry.tabId === item.tabId,
    );
  }

  function zipState(downloadId: unknown): ZipState {
    const key = String(downloadId);
    if (!state.zipDownloadStates[key]) {
      state.zipDownloadStates[key] = {
        createdAt: Date.now(),
        cancelRequested: false,
        queueRequested: false,
        queueStarted: false,
        removeAttempts: 0,
      };
    }
    return state.zipDownloadStates[key] as ZipState;
  }

  function sendQueueMessage(
    tabId: number,
    frameId: number | null | undefined,
    payload: unknown,
    callback: SendCallback,
  ): void {
    const handleResponse = (response: unknown) => {
      const error = consumeLastError();
      callback(error, response as QueueResponse, frameId);
    };

    try {
      const api = chromeApi() as ChromeLike;
      (api.tabs as Required<NonNullable<ChromeLike['tabs']>>).sendMessage(
        tabId,
        payload,
        Number.isInteger(frameId) ? { frameId: frameId as number } : {},
        handleResponse,
      );
    } catch (error) {
      callback(error as { message?: string }, null, frameId);
    }
  }

  function requestEminwonQueue(
    downloadItem: ZipItemLike | null | undefined,
    callback?: (started: boolean, detail?: unknown) => void,
  ): void {
    const done = typeof callback === 'function' ? callback : () => {};
    if (
      !downloadItem ||
      !Number.isInteger(downloadItem.tabId) ||
      (downloadItem.tabId as number) < 0 ||
      !canSendTabMessage()
    ) {
      done(false, { reason: 'queue-message-unavailable' });
      return;
    }
    const tabId = downloadItem.tabId as number;

    const zip = zipState(downloadItem.id);
    if (zip.queueStarted) {
      done(true, { reason: 'queue-already-started' });
      return;
    }
    if (zip.queueRequested) {
      done(false, { reason: 'queue-request-already-pending' });
      return;
    }
    zip.queueRequested = true;

    const payload = {
      type: deps.startQueueType,
      downloadId: downloadItem.id,
    };
    const frameIds = Array.from(new Set(eminwonFrameIds(tabId)));
    const targets: Array<number | null> = frameIds.length ? frameIds : [null];
    let finished = false;
    let remaining = targets.length;
    let lastFailure: QueueResponse | null = null;

    targets.forEach((frameId) => {
      sendQueueMessage(tabId, frameId, payload, (error, response, respondedFrameId) => {
        if (finished) {
          return;
        }
        if (error) {
          deps.debugWarn('e-minwon queue message failed', {
            downloadId: downloadItem.id,
            frameId: respondedFrameId,
            message: error.message,
          });
          lastFailure = {
            reason: 'message-failed',
            message: error.message,
            frameId: respondedFrameId as number | null,
          };
          remaining -= 1;
          if (remaining === 0) {
            zip.queueRequested = false;
            done(false, lastFailure);
          }
          return;
        }
        if (response && response.started) {
          finished = true;
          zip.queueStarted = true;
          done(true, response);
          return;
        }
        deps.debugWarn('e-minwon queue did not start', {
          downloadId: downloadItem.id,
          frameId: respondedFrameId,
          reason: response && response.reason,
          detail: response && response.detail,
        });
        lastFailure = response || { reason: 'queue-not-started', frameId: respondedFrameId as number | null };
        remaining -= 1;
        if (remaining === 0) {
          zip.queueRequested = false;
          done(false, lastFailure);
        }
      });
    });
  }

  function removeZipArtifact(downloadId: unknown): void {
    const api = chromeApi();
    if (!Number.isInteger(downloadId) || !(api && api.downloads)) {
      return;
    }
    const id = downloadId as number;

    const zip = zipState(id);
    zip.removeAttempts += 1;

    if (api.downloads.removeFile) {
      api.downloads.removeFile(id, () => {
        consumeLastError();
      });
    }
    if (api.downloads.erase) {
      api.downloads.erase({ id }, () => {
        consumeLastError();
      });
    }
  }

  function scheduleZipRemoval(downloadId: unknown): void {
    if (!Number.isInteger(downloadId)) {
      return;
    }
    ZIP_REMOVE_RETRY_DELAYS_MS.forEach((delay) => {
      setTimeout(() => removeZipArtifact(downloadId), delay);
    });
  }

  function cancelEminwonZip(downloadItem: ZipItemLike | null | undefined): void {
    if (!downloadItem || !Number.isInteger(downloadItem.id)) {
      return;
    }

    const zip = zipState(downloadItem.id);
    requestEminwonQueue(downloadItem, (started, detail) => {
      if (!started) {
        deps.debugWarn('leaving e-minwon ZIP download because queue did not start', {
          downloadId: downloadItem.id,
          detail,
        });
        return;
      }

      if (zip.cancelRequested) {
        scheduleZipRemoval(downloadItem.id);
        return;
      }

      zip.cancelRequested = true;
      const api = chromeApi();
      if (api && api.downloads && api.downloads.cancel) {
        api.downloads.cancel(downloadItem.id as number, () => {
          consumeLastError();
          scheduleZipRemoval(downloadItem.id);
        });
      } else {
        scheduleZipRemoval(downloadItem.id);
      }
    });
  }

  function maybeCancelEminwonZip(downloadItem: ZipItemLike | null | undefined): boolean {
    if (!deps.isEnabled()) {
      return false;
    }
    if (!isZipDownload(downloadItem)) {
      return false;
    }
    if (!isLikelyEminwonDownload(downloadItem)) {
      return false;
    }

    cancelEminwonZip(downloadItem);
    return true;
  }

  function notifyEminwonQueueDownloadStarted(
    entry: ReportEntry | null | undefined,
    downloadItem: ZipItemLike | null | undefined,
    suggestedFilename: string,
  ): boolean {
    const context = entry && entry.context;
    if (!context || context.source !== EMINWON_SOURCE || !context.queueBatchId) {
      return false;
    }
    if (!canSendTabMessage() || !entry || !Number.isInteger(entry.tabId) || entry.tabId < 0) {
      return false;
    }

    sendQueueMessage(
      entry.tabId,
      entry.frameId,
      {
        type: deps.queueDownloadStartedType,
        queueBatchId: context.queueBatchId,
        queueOrder: context.queueOrder || '',
        queueTargetIndex: context.queueTargetIndex || '',
        downloadId: downloadItem && downloadItem.id,
        filename: suggestedFilename || '',
      },
      () => {},
    );
    return true;
  }

  return {
    hasEminwonUrl,
    tabSource,
    eminwonFrameIds,
    hasEminwonTabEvidence,
    isLikelyEminwonDownload,
    zipState,
    sendQueueMessage,
    requestEminwonQueue,
    removeZipArtifact,
    scheduleZipRemoval,
    cancelEminwonZip,
    maybeCancelEminwonZip,
    notifyEminwonQueueDownloadStarted,
  };
}
