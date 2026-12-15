// 논문 다운로드가 어느 탭의 어느 논문 정보와 짝인지 정한다 (PLAN.md 8.1, 2.18).
// src/legacy/paper/background-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// 상태(store)는 팩토리 인스턴스가 넘기고, legacy 모듈의 값·함수는 deps로 받는다(core는 legacy를 import하지 않는다).
// paper-match.ts(상태 없는 판정)와 나눈 것은 tab-graph가 paper-match를 쓰기 때문에 순환 import를 피하려는 것이다.
import { isOutsideDetailReferrer } from '../sites/adapter-match';
import {
  academicSourceUrl,
  isAcademicSite,
  isKnownAcademicSite,
  isAllowedSiteUrl,
  isAllowedProxyUrl,
  looksLikeReportSite,
  sameUrl,
} from '../sites/site-policy';
import * as contextStore from './context-store';
import type { ContextEntry, ContextStore, StoredContext } from './context-store';
import {
  conflictingPaperIds,
  downloadUrlMatches,
  downloadValues,
  hostnameOf,
  isDocumentDownload,
  isLikelyViewerDownload,
  normalizeUrl,
  siteKey,
  VIEWER_LIKE_PATTERN,
  type DownloadLike,
} from './paper-match';
import * as paperMatch from './paper-match';
import * as tabGraph from './tab-graph';
import { validTabId } from './tab-graph';

export interface FocusInfo {
  focusedTabId?: number;
  activeTabIds?: number[];
}

export interface PaperMatchDeps {
  /** 논문 정보에 쓸 만한 서지가 있는가(background-core의 hasContextMetadata) */
  hasContextMetadata(context: StoredContext | null | undefined): boolean;
  /** 같은 학술 DB인지 볼 때 쓰는 호스트 패턴(논문 constants.KNOWN_HOST_PATTERNS) */
  knownHostPatterns: readonly RegExp[];
  /** 사이트 UI 문구가 섞이지 않은 제목인가(metadata.isUsableTitle) */
  isUsableTitle(title: unknown): boolean;
  /** dCollection 주소의 항목 번호(metadata.extractDcollectionId) */
  extractDcollectionId(url: string): string;
  /** 주소의 파일명 부분(filename.filenameFromUrl) */
  filenameFromUrl(url: unknown): string;
}

export interface ContextMatch {
  entry: ContextEntry;
  score: number;
  reason: string;
  itemId?: string;
  contextId?: string;
}

// 새 창·탭으로 열린 뷰어에서 받은 파일에 부모의 "갓 담은" 정보를 인정하는 시간
export const OPENER_CONTEXT_COPY_WINDOW_MS = 5000;

/** 같은 학술 DB인지 볼 때 쓰는 호스트 패턴(4.14에 legacy constants에서 옮김) */
export const KNOWN_HOST_PATTERNS: readonly RegExp[] = [
  /riss/i,
  /kci/i,
  /kiss/i,
  /dbpia/i,
  /earticle/i,
  /scholar.*kyobobook/i,
  /koreascience/i,
  /scienceon/i,
  /krm/i,
  /dcollection/i,
  /history\.seoul\.go\.kr/i,
];

// 2.1: 논문 쪽이 손을 떼는 판단이라 느슨한 판정을 쓴다(PLAN.md S1). 논문 constants.isBlacklistedSite와 같다.
const isBlacklistedSite = looksLikeReportSite;

export function createPaperMatcher(store: ContextStore, deps: PaperMatchDeps) {
  const graph = store.graph;

  function lineageLink(childTabId: unknown, ancestorTabId: unknown) {
    return tabGraph.lineageLink(graph, childTabId, ancestorTabId);
  }

  function hasExplicitContextMatch(context: StoredContext | null | undefined, item: DownloadLike | null | undefined) {
    if (!context || !item) return false;
    const same = sameUrl;
    return (
      [item.url, item.finalUrl].some((url) => same(context.downloadUrl, url)) ||
      [item.referrer, item.tabUrl].some((url) => same(context.pageUrl, url))
    );
  }

  // 권한을 거둔 뒤 다른 탭이나 세션에 남은 이전 서지도 다운로드 후보에서 제외한다.
  function stillAllowed(context: StoredContext): boolean {
    if (context.trust === 'allowed') return isAllowedSiteUrl(context.pageUrl);
    if (context.trust === 'proxy') return isAllowedProxyUrl(context.pageUrl);
    return true;
  }

  function isTrustedPaperContext(context: StoredContext | null | undefined): boolean {
    return Boolean(
      context &&
      stillAllowed(context) &&
      !isBlacklistedSite(context.pageUrl) &&
      (isKnownAcademicSite(context.pageUrl) || context.scholarly === true) &&
      deps.hasContextMetadata(context) &&
      Boolean(context.metadata && context.metadata.titleMain),
    );
  }

  function sameKnownPaperHost(left: unknown, right: unknown): boolean {
    const leftHost = hostnameOf(academicSourceUrl(left));
    const rightHost = hostnameOf(academicSourceUrl(right));
    if (!leftHost || !rightHost) {
      return false;
    }
    const knownHosts = deps.knownHostPatterns || [];
    return knownHosts.some((pattern) => pattern.test(leftHost) && pattern.test(rightHost));
  }

  function isActiveTabEntry(entry: ContextEntry | null | undefined, focusInfo: FocusInfo | null | undefined): boolean {
    if (!focusInfo || !Array.isArray(focusInfo.activeTabIds)) {
      return true;
    }
    const tabId = entry && entry.tabId;
    if (!Number.isInteger(tabId) || (tabId as number) < 0) {
      return true;
    }
    return focusInfo.activeTabIds.includes(tabId as number);
  }

  // 같은 탭이 그 컨텍스트를 담은 뒤 다른 페이지로 옮겨 갔고, 다운로드가 그 새 페이지에서
  // 시작됐다면(referrer가 탭의 현재 주소) 예전 논문 정보는 이 다운로드와 무관하다.
  function navigatedAwayFrom(
    entry: ContextEntry | null | undefined,
    downloadItem: DownloadLike | null | undefined,
  ): boolean {
    if (!entry || !entry.context || !downloadItem || !validTabId(downloadItem.tabId)) {
      return false;
    }
    const top = graph.tops[String(downloadItem.tabId)];
    const referrer = downloadItem.referrer || '';
    const same = sameUrl;
    if (!top || entry.context.capturedAt >= top.at || same(top.url, entry.context.pageUrl)) {
      return false;
    }
    // 2.10b: 컨텍스트를 담은 뒤 탭이 주소가 보이지 않는 페이지로 옮겨 갔다. 다운로드가 그 논문 페이지나
    // 학술 사이트에서 시작된 것이 아니면 예전 논문과 무관하다고 본다(출처를 모르면 옮겨 간 쪽으로 본다).
    if (top.hidden) {
      return !(referrer && (same(referrer, entry.context.pageUrl) || isAcademicSite(referrer)));
    }
    // 탭이 그 PDF 자체를 띄우고 있다(상세페이지 → PDF로 이동 → 저장). 이건 같은 논문이다.
    if (same(top.url, downloadItem.url) || same(top.url, downloadItem.finalUrl)) {
      return false;
    }
    if (referrer) {
      return same(referrer, top.url);
    }
    // 출처가 비어 있으면, 탭이 다른 사이트로 옮겨 갔는지로 판단한다.
    return siteKey(top.url) !== siteKey(entry.context.pageUrl) && !isAcademicSite(top.url);
  }

  // 크롬의 DownloadItem에는 탭 ID가 없다. 다운로드가 어느 탭에서 시작됐는지 알아낸다.
  //   1) referrer(다운로드를 시작한 페이지)가 지금 어느 탭의 주소이거나, 어느 탭에서 담은 페이지인가
  //   2) 그 PDF를 띄워 둔 탭이 있는가(PDF 뷰어에서 저장)
  // 탭 주소는 등록·허용 사이트에서만 보인다(2.10b, tabs 권한 없음). 2.10b 전에는 webNavigation으로 "다운로드 주소로
  // 막 이동한 탭"도 찾았지만 권한을 빼며 없앴다. 그런 다운로드는 컨텍스트의 주소·논문 ID 일치로 짝짓는다.
  function resolveDownloadTabId(downloadItem: DownloadLike | null | undefined): number {
    if (!downloadItem) return -1;
    if (validTabId(downloadItem.tabId)) return downloadItem.tabId;
    const same = sameUrl;
    const newest = (list: Array<{ tabId: number; at: number }>) => list.sort((a, b) => b.at - a.at)[0];
    const referrer = downloadItem.referrer || '';
    if (referrer) {
      const byTop = newest(
        Object.entries(graph.tops)
          .filter(([, top]) => top && same(top.url, referrer))
          .map(([tabId, top]) => ({ tabId: Number(tabId), at: top.at })),
      );
      if (byTop) return byTop.tabId;
      const byContext = newest(
        store.pendingContexts
          .concat(store.pageContexts)
          .filter((entry) => entry && entry.context && validTabId(entry.tabId) && same(entry.context.pageUrl, referrer))
          .map((entry) => ({ tabId: entry.tabId, at: entry.context.capturedAt })),
      );
      if (byContext) return byContext.tabId;
    }
    const urls = [downloadItem.url, downloadItem.finalUrl].filter(Boolean);
    const byViewer = newest(
      Object.entries(graph.tops)
        .filter(([, top]) => top && urls.some((url) => same(top.url, url)))
        .map(([tabId, top]) => ({ tabId: Number(tabId), at: top.at })),
    );
    return byViewer ? byViewer.tabId : -1;
  }

  function withResolvedTab<T extends DownloadLike | null | undefined>(downloadItem: T): T {
    if (!downloadItem || validTabId(downloadItem.tabId)) return downloadItem;
    const tabId = resolveDownloadTabId(downloadItem);
    return validTabId(tabId) ? (Object.assign({}, downloadItem, { tabId, tabIdResolved: true }) as T) : downloadItem;
  }

  // 2.10b(PLAN.md S8.4 2번): 다운로드를 시작한 페이지의 주소가 보이지 않으면(허용하지 않은 뷰어 등)
  // referrer로 탭을 찾을 수 없다. 그때는 다운로드 순간 사용자가 보고 있는 탭을 그 탭으로 본다. 단 다음이 모두 맞을 때만:
  // - 다운로드에 referrer가 있다(어느 페이지에서 시작했는지 모르면 활성 탭만으로 정하지 않는다)
  // - 그 탭이 주소가 보이지 않는 페이지에 있다는 기록이 있다. 주소가 보이는 탭이었다면 referrer로 찾았을 것이다.
  function withFocusedTab<T extends DownloadLike | null | undefined>(
    downloadItem: T,
    focusInfo: FocusInfo | null | undefined,
  ): T {
    if (!downloadItem || validTabId(downloadItem.tabId) || !downloadItem.referrer) return downloadItem;
    const tabId = focusInfo && focusInfo.focusedTabId;
    if (!validTabId(tabId)) return downloadItem;
    const top = graph.tops[String(tabId)];
    if (!top || !top.hidden) return downloadItem;
    return Object.assign({}, downloadItem, { tabId, tabIdResolved: true, tabIdFromFocus: true }) as T;
  }

  // 지금 보고 있는 탭으로 다운로드의 탭을 정해야 할 수도 있는가(포커스 조회를 문 앞에서 먼저 할지).
  function mayNeedFocusedTab(downloadItem: DownloadLike | null | undefined): boolean {
    return Boolean(
      downloadItem &&
      !validTabId(downloadItem.tabId) &&
      downloadItem.referrer &&
      isDocumentDownload(downloadItem) &&
      store.pendingContexts.some((entry) => entry && isTrustedPaperContext(entry.context)),
    );
  }

  // 다운로드가 그 논문 페이지에서 시작됐다고 볼 수 있는가(같은 사이트에서 시작했거나 출처를 모름).
  function referrerFitsContext(
    entry: ContextEntry | null | undefined,
    downloadItem: DownloadLike | null | undefined,
  ): boolean {
    const referrer = downloadItem && downloadItem.referrer;
    if (!referrer) return true;
    const pageUrl = entry && entry.context && entry.context.pageUrl;
    if (sameUrl(referrer, pageUrl)) return true;
    if (isAcademicSite(referrer)) return true;
    const left = siteKey(referrer);
    return Boolean(left && left === siteKey(pageUrl));
  }

  // 새 탭이 열린 뒤 곧바로(리디렉션 포함) 도착한 페이지에서 받은 것인가. 자식 탭에서 한참 뒤
  // 다른 사이트로 옮겨 다니다 받은 파일까지 부모 논문 이름을 붙이지 않기 위한 조건이다.
  function childStayedOnViewer(
    downloadItem: DownloadLike | null | undefined,
    link: { at: number } | null | undefined,
  ): boolean {
    const top = graph.tops[String(downloadItem && downloadItem.tabId)];
    if (!top || !link || top.at - link.at <= 15000) return true;
    // 2.10b: 주소가 보이지 않는 페이지가 한참 뒤에 떴다.
    // - 처음부터 주소가 보이지 않은 탭(허용하지 않은 뷰어)은 언제 열렸는지 알 수 없으므로(첫 로딩이 느릴 수 있다)
    //   시간으로 거르지 않고 뷰어 모양 판정(childLooksLikeViewer, referrer 기준)에 맡긴다.
    // - 주소가 보이던 탭이 나중에 숨은 페이지로 갔으면, 다운로드를 시작한 페이지가 학술 사이트일 때만 뷰어로 본다.
    if (top.hidden) {
      if (!top.firstUrl) return true;
      return Boolean(downloadItem && downloadItem.referrer && isAcademicSite(downloadItem.referrer));
    }
    // 같은 사이트 안에서 주소만 바뀐 것(뷰어의 쪽 넘김 등)이거나 학술 사이트면 계속 뷰어로 본다.
    return siteKey(top.url) === top.firstSite || isAcademicSite(top.url);
  }

  // 자식 탭이 부모 논문의 원문을 띄운 창으로 보이는가. 학술 사이트이거나, 부모와 같은 사이트이거나,
  // 주소가 뷰어·원문·PDF 모양일 때만 부모 논문 이름을 물려준다(아무 새 탭에나 붙이지 않도록).
  function childLooksLikeViewer(
    downloadItem: DownloadLike | null | undefined,
    entry: ContextEntry | null | undefined,
  ): boolean {
    const top = graph.tops[String(downloadItem && downloadItem.tabId)];
    // 2.10b: 탭의 주소가 한 번도 보이지 않았으면(허용하지 않은 뷰어) 다운로드를 시작한 페이지 주소(referrer)로 판단한다.
    const first = (top && (top.firstUrl || top.url)) || (downloadItem && downloadItem.referrer) || '';
    if (!first) return true;
    if (
      isAcademicSite(first) ||
      [downloadItem && downloadItem.url, downloadItem && downloadItem.finalUrl].some(
        (url) => url && isAcademicSite(url),
      )
    )
      return true;
    if (siteKey(first) && siteKey(first) === siteKey(entry && entry.context && entry.context.pageUrl)) return true;
    try {
      const parsed = new URL(first);
      return VIEWER_LIKE_PATTERN.test(decodeURIComponent(parsed.pathname + parsed.search));
    } catch (_error) {
      return false;
    }
  }

  // 같은 탭이거나 그 탭을 연 조상 탭에서 온 신뢰할 만한 논문 정보가 있는가.
  function hasRelatedTrustedContext(downloadItem: DownloadLike | null | undefined): boolean {
    if (!downloadItem || !validTabId(downloadItem.tabId)) {
      return false;
    }
    return store.pendingContexts.some((entry) => {
      if (!entry || !isTrustedPaperContext(entry.context)) return false;
      if (entry.tabId === downloadItem.tabId) {
        return !navigatedAwayFrom(entry, downloadItem) && referrerFitsContext(entry, downloadItem);
      }
      const link = lineageLink(downloadItem.tabId, entry.tabId);
      return Boolean(
        link &&
        entry.context.capturedAt <= link.at + 2000 &&
        childStayedOnViewer(downloadItem, link) &&
        childLooksLikeViewer(downloadItem, entry),
      );
    });
  }

  // 2.4: 콘텐츠 스크립트도 쓰도록 dCollection 번호 추출은 metadata.ts에 있다(deps로 받는다).
  function extractPaperId(urlText: string | null | undefined): string {
    return paperMatch.extractPaperId(urlText, deps.extractDcollectionId);
  }

  function basename(value: unknown): string {
    return deps.filenameFromUrl(value || '');
  }

  function contextScore(
    entry: ContextEntry | null | undefined,
    downloadItem: DownloadLike | null | undefined,
    now: number,
    focusInfo?: FocusInfo | null,
  ): number {
    if (!entry || !entry.context || !downloadItem) {
      return 0;
    }
    const context = entry.context;
    const itemUrl = normalizeUrl(downloadItem.finalUrl || downloadItem.url || '');
    const itemReferrer = normalizeUrl(downloadItem.referrer || downloadItem.tabUrl || '');
    const contextUrl = normalizeUrl(context.downloadUrl || '');
    const pageUrl = normalizeUrl(context.pageUrl || '');
    const originalFilename = normalizeUrl(
      context.originalFilename || (context.metadata && context.metadata.originalFilename) || '',
    );
    const itemFilename = normalizeUrl(downloadItem.filename || '');
    let score = 0;
    const age = now - context.capturedAt;
    // 같은 탭이라도 그 뒤에 다른 페이지로 옮겨 가서 받은 파일이면 같은 탭 가산점을 주지 않는다.
    const sameTab =
      Number.isInteger(downloadItem.tabId) &&
      (downloadItem.tabId as number) >= 0 &&
      entry.tabId === downloadItem.tabId &&
      !navigatedAwayFrom(entry, downloadItem);
    // 이 다운로드 탭을 연 조상 탭(원문보기 팝업·새 탭 뷰어의 부모)에서 온 정보인가.
    // 자식 탭이 열리기 전에 담긴 정보만 인정한다. 그 뒤에 부모 탭이 다른 논문으로 옮겨 갔다면
    // 그건 지금 받는 파일과 관계없다.
    const lineage = !sameTab && validTabId(entry.tabId) ? lineageLink(downloadItem.tabId, entry.tabId) : null;
    const lineageValid = Boolean(
      lineage &&
      context.capturedAt <= lineage.at + 2000 &&
      childStayedOnViewer(downloadItem, lineage) &&
      childLooksLikeViewer(downloadItem, entry),
    );
    const freshContext = age >= 0 && age <= OPENER_CONTEXT_COPY_WINDOW_MS;
    // 약한 근거(같은 학술 사이트라는 사실, 최근에 담겼다는 사실)는 여러 창에 학술
    // 사이트를 띄워두면 전부 동점이 된다. 지금 보고 있지 않은 탭의 컨텍스트에는
    // 이 가산점을 주지 않아, 다른 창의 논문 이름이 넘어오는 것을 막는다.
    // 강한 근거(논문 ID·URL·같은 탭·원본 파일명 일치)는 그대로 인정한다.
    const weakEvidenceAllowed = isActiveTabEntry(entry, focusInfo);

    const downloadId = explicitPaperId(downloadItem);
    const itemId = downloadId || extractPaperId(downloadItem.tabUrl || '');
    const contextId = extractPaperId(pageUrl) || extractPaperId(contextUrl);
    if (itemId && contextId && itemId === contextId) {
      score += 12;
    } else if (conflictingPaperIds(downloadId, contextId)) {
      // 다운로드 주소나 출발 페이지가 다른 논문 ID를 가리키면 어떤 가산점으로도 이 정보를 쓰지 않는다.
      return -100;
    }

    if (sameTab) {
      score += 8;
    }
    if (lineageValid) {
      score += (lineage as { depth: number }).depth === 1 ? 8 : 6;
    }
    // 2.3(PLAN.md S2): 원본은 두 주소가 서로를 부분 문자열로 포함하기만 해도 가산했다. 그래서 컨텍스트가
    // 사이트 첫 화면(https://www.riss.kr/) 같은 주소를 밝히면 그 사이트의 모든 다운로드에 붙었다.
    // 이제는 정확히 같거나, 같은 출처에서 루트가 아닌 경로로 시작하는 경우(예: 뒤에 ?download=1이 붙음)만 인정한다.
    if (contextUrl && itemUrl && downloadUrlMatches(contextUrl, itemUrl)) {
      score += 8;
    }
    if (
      pageUrl &&
      itemReferrer &&
      (itemReferrer === pageUrl || itemReferrer.includes(pageUrl) || pageUrl.includes(itemReferrer))
    ) {
      score += 6;
    }
    if (
      weakEvidenceAllowed &&
      (sameTab || freshContext) &&
      pageUrl &&
      itemUrl &&
      sameKnownPaperHost(pageUrl, itemUrl)
    ) {
      score += 5;
    }
    if (
      weakEvidenceAllowed &&
      (sameTab || freshContext) &&
      contextUrl &&
      itemUrl &&
      sameKnownPaperHost(contextUrl, itemUrl)
    ) {
      score += 5;
    }
    if (contextUrl && itemUrl && basename(contextUrl) && itemUrl.includes(basename(contextUrl))) {
      score += 4;
    }
    if (originalFilename && itemFilename && itemFilename.includes(originalFilename)) {
      score += 4;
    }

    if (weakEvidenceAllowed) {
      if (freshContext && !entry.consumedAt) {
        score += 3;
      } else if (age >= 0 && age < store.ttlMs) {
        score += 1;
      }
    }

    // 여러 창에 학술 사이트를 띄워둔 상태에서 창 간 오염을 막는 축이다.
    if (focusInfo && Number.isInteger(entry.tabId) && entry.tabId >= 0) {
      if (entry.tabId === focusInfo.focusedTabId) {
        score += 6;
      } else if (Array.isArray(focusInfo.activeTabIds) && focusInfo.activeTabIds.includes(entry.tabId)) {
        score += 2;
      }
    }
    return score;
  }

  function contextAge(entry: ContextEntry | null | undefined, now: number): number {
    return now - (entry && entry.context ? entry.context.capturedAt : 0);
  }

  function isFreshContextEntry(entry: ContextEntry | null | undefined, now: number): boolean {
    const age = contextAge(entry, now);
    return age >= 0 && age <= OPENER_CONTEXT_COPY_WINDOW_MS;
  }

  function contextIdForEntry(entry: ContextEntry | null | undefined): string {
    if (!entry || !entry.context) {
      return '';
    }
    return extractPaperId(entry.context.pageUrl) || extractPaperId(entry.context.downloadUrl);
  }

  // KCI는 최초 요청에만 artiId가 있고 리디렉션 뒤에는 파일 번호만 남는다.
  // 두 주소 모두 ID가 없으면 실제 출발 페이지까지 대조한다. 추정한 탭 주소는 배제 근거로 쓰지 않는다.
  function explicitPaperId(item: DownloadLike | null | undefined): string {
    return (
      extractPaperId(item?.finalUrl || '') || extractPaperId(item?.url || '') || extractPaperId(item?.referrer || '')
    );
  }

  function itemIdForDownload(downloadItem: DownloadLike | null | undefined): string {
    return explicitPaperId(downloadItem) || extractPaperId(downloadItem?.tabUrl || '');
  }

  // 일반 허용 사이트에서는 등록 학술 페이지가 직접 연 원문 뷰어에만 부모 서지를 물려준다.
  // 다른 문서나 일반 첨부로 넘어간 뒤에는 탭 관계만으로 연결하지 않는다.
  function openedInAllowedViewer(entry: ContextEntry, item: DownloadLike | null | undefined): boolean {
    if (!item?.referrer || !validTabId(item.tabId) || !isDocumentDownload(item)) return false;
    const link = graph.parents[String(item.tabId)];
    const top = graph.tops[String(item.tabId)];
    if (!link || link.parent !== entry.tabId || !top || entry.context.capturedAt > link.at) return false;
    if (!sameUrl(top.firstUrl, item.referrer) || !sameUrl(top.url, item.referrer)) return false;
    return (
      isKnownAcademicSite(entry.context.pageUrl) &&
      isTrustedPaperContext(entry.context) &&
      sameUrl(graph.tops[String(link.parent)]?.url, entry.context.pageUrl) &&
      /\/(?:view|viewer|pdfviewer|fulltext)(?:[./]|$)/i.test(new URL(top.url).pathname)
    );
  }

  function selectContextMatch(
    downloadItem: DownloadLike | null | undefined,
    nowValue?: unknown,
    focusInfo?: FocusInfo | null,
  ): ContextMatch | null {
    const now = Number(nowValue) || Date.now();
    contextStore.cleanupContexts(store, now);
    let best: ContextMatch | null = null;
    const knownAcademicDownload = downloadValues(downloadItem).some((value) => isAcademicSite(value));
    const explicit = store.pendingContexts.filter(
      (entry) => isTrustedPaperContext(entry.context) && hasExplicitContextMatch(entry.context, downloadItem),
    );
    // The public download handler gates unknown hosts on an explicit match first.
    // Preserve legacy viewer matching for callers already carrying academic evidence.
    // 다운로드 주소가 다른 논문 ID를 가리키는 정보는 어떤 폴백에서도 후보가 아니다.
    const downloadPaperId = explicitPaperId(downloadItem);
    // 4.10: 상세 화면 규칙(pages.detail)을 적은 사이트의 상세 아닌 화면(프로필·검색 …)에서 시작된 다운로드면, 같은 논문이라는
    // 강한 근거(논문 ID 일치, 다운로드 주소가 정확히 같음)가 있는 정보만 후보다. 그 화면은 일부러 정보를 담지 않아서, 남은
    // 후보는 앞서 본 다른 논문뿐이다(아카데미아 논문 → 같은 탭 프로필 → 다른 첨부에 앞 논문의 이름이 붙었다).
    // 리서치게이트·아카데미아만 해당한다. 다른 사이트의 짝짓기는 그대로다.
    const fromOutsideDetail = isOutsideDetailReferrer(downloadItem && downloadItem.referrer);
    // 허용한 일반 사이트에는 뉴스·블로그도 있다. 다른 페이지에서 같은 파일명으로
    // 받은 첨부에 직전 논문의 서지가 넘어가지 않게 출발 페이지나 PDF 주소를 대조한다.
    const fromOptionalSite = isAllowedSiteUrl(downloadItem?.referrer) && !isKnownAcademicSite(downloadItem?.referrer);
    const itemPaperId = itemIdForDownload(downloadItem);
    const strongMatch = (entry: ContextEntry) => {
      const contextId = contextIdForEntry(entry);
      const urls = [downloadItem && downloadItem.url, downloadItem && downloadItem.finalUrl].filter(
        (url): url is string => Boolean(url),
      );
      return (
        Boolean(itemPaperId && contextId && itemPaperId === contextId) ||
        urls.some((url) => entry.context.downloadUrl && downloadUrlMatches(entry.context.downloadUrl, url))
      );
    };
    const candidates = (!knownAcademicDownload && explicit.length ? explicit : store.pendingContexts).filter(
      (entry) =>
        stillAllowed(entry.context) &&
        !conflictingPaperIds(downloadPaperId, contextIdForEntry(entry)) &&
        (!fromOptionalSite ||
          sameUrl(entry.context.pageUrl, downloadItem?.referrer) ||
          sameUrl(entry.context.downloadUrl, downloadItem?.url) ||
          sameUrl(entry.context.downloadUrl, downloadItem?.finalUrl) ||
          openedInAllowedViewer(entry, downloadItem)) &&
        (!fromOutsideDetail || strongMatch(entry)),
    );
    for (const entry of candidates) {
      const score = contextScore(entry, downloadItem, now, focusInfo);
      if (
        !best ||
        score > best.score ||
        (score === best.score && entry.context.capturedAt > best.entry.context.capturedAt)
      ) {
        best = { entry, score, reason: 'best-score' };
      }
    }
    if ((!best || best.score < 4) && candidates.length === 1) {
      const only = candidates[0] as ContextEntry;
      if (
        !only.consumedAt &&
        isFreshContextEntry(only, now) &&
        only.context.metadata &&
        only.context.metadata.titleMain &&
        isActiveTabEntry(only, focusInfo)
      ) {
        best = { entry: only, score: best ? best.score : 0, reason: 'single-fresh-context' };
      }
    }
    if ((!best || best.score < 3) && isLikelyViewerDownload(downloadItem)) {
      const recent = candidates
        .filter((entry) => {
          const title = entry && entry.context && entry.context.metadata && entry.context.metadata.titleMain;
          return (
            !entry.consumedAt &&
            isFreshContextEntry(entry, now) &&
            title &&
            isActiveTabEntry(entry, focusInfo) &&
            deps.isUsableTitle(title)
          );
        })
        .sort((left, right) => right.context.capturedAt - left.context.capturedAt)[0];
      if (recent) {
        best = { entry: recent, score: 3, reason: 'recent-viewer-context' };
      }
    }
    if (!best || best.score < 3) {
      return null;
    }
    return Object.assign(best, {
      itemId: itemIdForDownload(downloadItem),
      contextId: contextIdForEntry(best.entry),
    });
  }

  function selectContextEntry(
    downloadItem: DownloadLike | null | undefined,
    nowValue?: unknown,
    focusInfo?: FocusInfo | null,
  ): ContextEntry | null {
    const match = selectContextMatch(downloadItem, nowValue, focusInfo);
    return match ? match.entry : null;
  }

  return {
    lineageLink,
    hasExplicitContextMatch,
    isTrustedPaperContext,
    sameKnownPaperHost,
    isActiveTabEntry,
    navigatedAwayFrom,
    resolveDownloadTabId,
    withResolvedTab,
    withFocusedTab,
    mayNeedFocusedTab,
    referrerFitsContext,
    childStayedOnViewer,
    childLooksLikeViewer,
    hasRelatedTrustedContext,
    extractPaperId,
    contextScore,
    contextAge,
    isFreshContextEntry,
    contextIdForEntry,
    itemIdForDownload,
    selectContextMatch,
    selectContextEntry,
  };
}

export type PaperMatcher = ReturnType<typeof createPaperMatcher>;
