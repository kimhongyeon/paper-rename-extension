// 보고서 다운로드와 수집한 보고서 정보를 짝짓는다 (PLAN.md 8.1, 2.18).
// src/legacy/report/background-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// 상태(state)는 팩토리 인스턴스가 넘기고, legacy 모듈의 값·함수는 deps로 받는다.
import { isReportSite, sameUrl } from '../sites/site-policy';

export interface ReportContext {
  capturedAt: number;
  source?: string;
  pageUrl?: string;
  downloadUrl?: string;
  originalFilename?: string;
  fileTitle?: string;
  fileIdx?: string;
  queueBatchId?: string;
  queueOrder?: unknown;
  [key: string]: unknown;
}

export interface ReportEntry {
  context: ReportContext;
  tabId: number;
  frameId?: number;
}

export interface ReportItemLike {
  url?: string;
  finalUrl?: string;
  referrer?: string;
  tabUrl?: string;
  filename?: string;
  tabId?: number;
}

export interface ReportMatchState {
  pendingContexts: ReportEntry[];
}

export interface ReportMatchDeps {
  /** 컨텍스트를 남기는 시간 */
  contextTtlMs: number;
  /** e-minwon 출처 이름(constants.SOURCES.EMINWON) */
  eminwonSource: string;
  /** 오래된 컨텍스트·탭 출처·ZIP 상태를 정리한다(background-core의 cleanupContexts) */
  cleanupContexts(now: number): void;
  /** 다운로드 주소에 e-minwon 호스트가 있는가 */
  hasEminwonUrl(item: ReportItemLike): boolean;
  /** 그 탭이 e-minwon 페이지라는 기록이 있는가 */
  hasEminwonTabEvidence(tabId: number): boolean;
  /** 주소의 파일명 부분(filename.filenameFromUrl) */
  filenameFromUrl(url: unknown): string;
}

/** 판정에 쓰는 다운로드 주소·이름 값들(보고서 쪽 순서와 빈 값 처리) */
export function reportDownloadValues(item: (ReportItemLike & { mime?: string }) | null | undefined): string[] {
  return [
    item && item.filename,
    item && item.finalUrl,
    item && item.url,
    item && item.referrer,
    item && item.tabUrl,
  ].map((value) => String(value || ''));
}

export function normalizeReportUrl(value: unknown): string {
  if (!value) {
    return '';
  }
  try {
    return decodeURIComponent(String(value));
  } catch (_error) {
    return String(value);
  }
}

export function hostFromUrl(url: unknown): string {
  if (!url) {
    return '';
  }
  try {
    const clean = String(url).trim();
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
      return '';
    }
    return new URL(clean).hostname;
  } catch (_error) {
    return '';
  }
}

export function hasReportEvidence(context: ReportContext, item: ReportItemLike | null | undefined): boolean {
  const values = [item && item.url, item && item.finalUrl, item && item.referrer, item && item.tabUrl];
  // A generic filename or stale same-tab context does not establish ownership.
  return (
    values.some((value) => isReportSite(value)) ||
    [item && item.url, item && item.finalUrl].some((value) => sameUrl(context.downloadUrl, value))
  );
}

export function createReportMatcher(state: ReportMatchState, deps: ReportMatchDeps) {
  const normalizeUrl = normalizeReportUrl;

  function basename(value: unknown): string {
    return deps.filenameFromUrl(value || '');
  }

  function urlScore(context: ReportContext, item: ReportItemLike | null | undefined): number {
    const contextUrl = normalizeUrl(context.downloadUrl);
    const itemUrl = normalizeUrl((item && (item.finalUrl || item.url)) || '');
    const itemFilename = normalizeUrl((item && item.filename) || '');
    const originalFilename = normalizeUrl(context.originalFilename || context.fileTitle || '');

    let score = 0;
    if (
      contextUrl &&
      itemUrl &&
      (itemUrl === contextUrl || itemUrl.includes(contextUrl) || contextUrl.includes(itemUrl))
    ) {
      score += 8;
    }
    if (contextUrl && itemUrl && basename(contextUrl) && itemUrl.includes(basename(contextUrl))) {
      score += 4;
    }
    if (originalFilename && itemFilename && itemFilename.includes(originalFilename)) {
      score += 4;
    }
    if (context.fileIdx && itemUrl.includes(context.fileIdx)) {
      score += 3;
    }

    const contextHost = hostFromUrl(context.pageUrl);
    const itemHost = hostFromUrl(itemUrl);
    if (contextHost && itemHost && contextHost === itemHost) {
      score += 6;
    }

    return score;
  }

  function contextScore(
    entry: ReportEntry | null | undefined,
    item: ReportItemLike | null | undefined,
    now: number,
  ): number {
    if (!entry || !entry.context || !hasReportEvidence(entry.context, item)) return 0;
    let score = urlScore(entry.context, item);
    if ([item && item.referrer, item && item.tabUrl].some((value) => isReportSite(value))) score += 6;
    if (item && (item.tabId as number) >= 0 && entry.tabId === item.tabId) {
      score += 8;
    }

    const age = now - entry.context.capturedAt;
    if (age >= 0 && age < 5000) {
      score += 3;
    } else if (age < deps.contextTtlMs) {
      score += 1;
    }

    return score;
  }

  function chooseContextEntry(item: ReportItemLike | null | undefined): ReportEntry | null {
    const now = Date.now();
    deps.cleanupContexts(now);
    const itemTabId = item && Number.isInteger(item.tabId) ? (item.tabId as number) : -1;

    const queueEntry = state.pendingContexts
      .filter(
        (entry) =>
          entry.context &&
          entry.context.source === deps.eminwonSource &&
          entry.context.queueBatchId &&
          item &&
          (deps.hasEminwonUrl(item) ||
            (itemTabId >= 0 && entry.tabId === itemTabId && deps.hasEminwonTabEvidence(itemTabId))),
      )
      .sort((left, right) => {
        const leftOrder = Number(left.context.queueOrder) || 0;
        const rightOrder = Number(right.context.queueOrder) || 0;
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return left.context.capturedAt - right.context.capturedAt;
      })[0];

    if (queueEntry) {
      state.pendingContexts = state.pendingContexts.filter((entry) => entry !== queueEntry);
      return queueEntry;
    }

    let best: { entry: ReportEntry; score: number } | null = null;
    for (const entry of state.pendingContexts) {
      if (entry.context && entry.context.source === deps.eminwonSource && entry.context.queueBatchId) {
        continue;
      }
      const score = contextScore(entry, item, now);
      if (
        !best ||
        score > best.score ||
        (score === best.score && entry.context.capturedAt > best.entry.context.capturedAt)
      ) {
        best = { entry, score };
      }
    }

    if (!best || best.score < 4) {
      return null;
    }

    const chosen = best.entry;
    state.pendingContexts = state.pendingContexts.filter((entry) => entry !== chosen);
    return chosen;
  }

  return { urlScore, contextScore, chooseContextEntry };
}
