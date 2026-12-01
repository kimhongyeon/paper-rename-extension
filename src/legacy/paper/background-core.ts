// @ts-nocheck -- 1단계 이식 코드. 2.18에서 나누며 타입을 붙인다(PLAN.md 8.1).
// 원본: legacy-paper/src/background.js. 1단계 이식: 모듈 최상위 상태를 팩토리 안으로 옮기고,
// 공존 프로토콜(coop.js)과 다운로드·메시지 리스너 등록을 뺐다. 그 밖의 본문은 그대로다.
// chrome.* 콜백 호출과 hasChromeApi 검사는 2.18까지 그대로 둔다(크롬에서 WXT의 browser는 chrome과 같다).
import { readBoundedText } from '../../core/net/bounded-text';
import { typeAllowsRename } from '../../core/download/document-type';
import { capContexts } from '../../core/match/context-cap';
import * as constants from './constants';
import * as filenameModule from './filename';
import * as metadataModule from './metadata';

/**
 * @param options.onEnabledChange 주어지면 updateActionState가 툴바를 직접 바꾸지 않고 켜짐 여부만 알린다.
 *   통합 확장에서는 두 쪽의 상태를 합쳐 엔트리포인트가 툴바를 정한다(원본 테스트는 옵션 없이 원래 동작을 쓴다).
 */
export function createPaperBackground(options = {}) {
  let settingsCache = filenameModule.safeSettings();
  let pendingContexts = [];
  let pageContexts = [];
  // 탭 계보: 원문보기/뷰어가 새 탭·팝업으로 열려도 "어느 논문 페이지에서 열었는지"를 추적한다.
  // { [childTabId]: { parent: tabId, at: ms } }
  let tabParents = {};
  // 탭의 최상위 문서 URL이 마지막으로 바뀐 시각. 같은 탭에서 다른 페이지로 옮긴 뒤 받은
  // 파일에 이전 논문 이름이 붙는 것을 막는 데 쓴다. { [tabId]: { url, at } }
  let tabTops = {};
  let recentDiagnostics = [];
  let diagnosticsEnabled = false;
  let contextsRestored = false;
  let restoreInFlight = false;
  let restoreCallbacks = [];
  let needsPersistAfterRestore = false;
  let forgottenTabsDuringRestore = new Set();
  const RECENT_CONTEXTS_STORAGE_KEY = 'paperRenameRecentContexts';
  const PAGE_CONTEXTS_STORAGE_KEY = 'paperRenamePageContexts';
  const TAB_GRAPH_STORAGE_KEY = 'paperRenameTabGraph';
  const TAB_GRAPH_TTL_MS = 2 * 60 * 60 * 1000;
  const MAX_TAB_GRAPH_ENTRIES = 200;
  const TAB_GRAPH_GRACE_MS = 2 * 60 * 1000;
  const TAB_GRAPH_PERSIST_DELAY_MS = 300;
  let graphPersistTimer = null;
  const MAX_LINEAGE_DEPTH = 4;
  const OPENER_CONTEXT_COPY_WINDOW_MS = 5000;
  // onDeterminingFilename 안에서 fetch가 다운로드를 붙잡고 있지 않도록 상한을 둔다.
  // 포커스/활성 탭 조회가 응답하지 않아도 다운로드가 멈추지 않도록 하는 상한.
  const FOCUS_INFO_TIMEOUT_MS = 700;
  // 파일명 한 조각의 UTF-8 바이트 상한을 OS에 맞춰 정한다.
  // Windows(NTFS)는 255 UTF-16 단위라 사용자의 문자 수 설정이 먼저 걸리므로 상한이 필요 없고,
  // macOS(APFS)/리눅스(ext4 등)는 255바이트라 한글 제목이 쉽게 넘쳐 별도 상한이 필요하다.
  // navigator는 서비스 워커에서 동기로 읽히므로 getPlatformInfo의 비동기 경합이 없다.
  function detectFilenameByteLimit() {
    const cap = Number(constants.MAX_FILENAME_BYTES) || 235;
    try {
      if (typeof navigator === 'undefined') {
        return cap;
      }
      const platform = String(
        (navigator.userAgentData && navigator.userAgentData.platform) ||
          navigator.platform ||
          navigator.userAgent ||
          '',
      );
      return /^win|windows/i.test(platform) ? 0 : cap;
    } catch (_error) {
      return cap;
    }
  }

  const filenameByteLimit = detectFilenameByteLimit();

  function renderDownloadFilename(entry, downloadItem) {
    const metadata = Object.assign({}, entry.context.metadata, {
      originalFilename: entry.context.metadata.originalFilename || entry.context.originalFilename,
    });
    return filenameModule.renderFilename(metadata, settingsCache, downloadItem, {
      maxBytes: filenameByteLimit,
    });
  }

  function hasChromeApi(path) {
    let current = typeof chrome !== 'undefined' ? chrome : null;
    for (const key of path) {
      current = current && current[key];
    }
    return Boolean(current);
  }

  function consumeLastError() {
    return typeof chrome !== 'undefined' && chrome.runtime ? chrome.runtime.lastError : null;
  }

  function updateActionState(settings) {
    if (typeof options.onEnabledChange === 'function') {
      options.onEnabledChange(filenameModule.safeSettings(settings).enabled !== false);
      return;
    }
    if (!hasChromeApi(['action'])) {
      return;
    }
    const enabled = filenameModule.safeSettings(settings).enabled !== false;
    if (chrome.action.setBadgeText) {
      chrome.action.setBadgeText({ text: enabled ? '' : constants.ACTION.OFF_BADGE_TEXT });
    }
    if (chrome.action.setBadgeBackgroundColor) {
      chrome.action.setBadgeBackgroundColor({ color: constants.ACTION.OFF_BADGE_COLOR });
    }
    if (chrome.action.setTitle) {
      chrome.action.setTitle({
        title: enabled ? constants.ACTION.DEFAULT_TITLE : constants.ACTION.DISABLED_TITLE,
      });
    }
  }

  function loadSettings(callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (!hasChromeApi(['storage', 'sync', 'get'])) {
      settingsCache = filenameModule.safeSettings(settingsCache);
      updateActionState(settingsCache);
      done(settingsCache);
      return;
    }
    chrome.storage.sync.get(constants.SETTINGS_STORAGE_KEY, (result) => {
      settingsCache = filenameModule.safeSettings(result && result[constants.SETTINGS_STORAGE_KEY]);
      updateActionState(settingsCache);
      done(settingsCache);
    });
  }

  function cleanupContexts(now) {
    const currentTime = Number(now) || Date.now();
    pendingContexts = pendingContexts.filter(
      (entry) => entry && entry.context && currentTime - entry.context.capturedAt < constants.CONTEXT_TTL_MS,
    );
    // B10(PLAN.md 8절): 전체 30개 대신 탭마다 30개, 전체 200개.
    pendingContexts = capContexts(pendingContexts);
  }

  function hasContextMetadata(context) {
    const metadata = context && context.metadata;
    if (!metadata) {
      return false;
    }
    const authors = Array.isArray(metadata.authors) ? metadata.authors : [];
    const title = String(metadata.titleMain || '');
    const hasPaperIdentity = Boolean(
      title || authors.length || metadata.journalName || metadata.publisher || metadata.pageFirst,
    );
    if (!hasPaperIdentity) {
      return false;
    }
    if (
      (metadata.source || context.source) === constants.SOURCES.DCOLLECTION &&
      /(?:dCollection\s*디지털\s*학술정보\s*유통시스템|디지털\s*학술정보\s*유통시스템)/i.test(title)
    ) {
      return false;
    }

    // 다인 공저(이공·의학계)나 영문 풀네임 공저를 거부하지 않되,
    // 단일 항목에 기관명 문단이 통째로 들어온 오염 데이터는 차단한다.
    if (authors.length > 80) {
      return false;
    }
    const hasPollutedAuthorItem = authors.some((name) => {
      const text = String(name || '').trim();
      const maxItemLen = /[\uac00-\ud7a3]/.test(text) ? 25 : 50;
      return text.length > maxItemLen;
    });
    if (hasPollutedAuthorItem) {
      return false;
    }
    const totalAuthorLength = authors.reduce((sum, name) => sum + String(name || '').length, 0);
    if (totalAuthorLength > 800) {
      return false;
    }

    const orgKeywords = /(?:관리소|박물관|연구소|대학교|대학원|유산원|연구원|기획단|문화재|유산청)/;
    const orgMatchCount = authors.filter((name) => orgKeywords.test(String(name || ''))).length;
    if (orgMatchCount >= 2) {
      return false;
    }

    return Boolean(
      metadata.titleMain ||
      authors.length ||
      metadata.journalName ||
      metadata.publisher ||
      metadata.year ||
      metadata.pageFirst,
    );
  }

  // 서비스 워커는 30초만 쉬어도 내려가며 메모리를 잃는다. 수집한 논문 정보는
  // storage.session(브라우저를 닫으면 사라짐, 디스크에 남지 않음)에만 둔다. MV3에는 session이 항상 있으므로
  // 디스크(local)로 폴백하지 않는다(2.12, PLAN.md S11). session이 없으면 메모리에만 둔다.
  function contextArea() {
    if (hasChromeApi(['storage', 'session', 'set'])) return chrome.storage.session;
    return null;
  }

  // 2.12(PLAN.md S11): 탭 계보와 탭 주소는 논문 정보가 있는 탭, 또는 그런 탭이 (조상으로) 연 탭의 것만 남긴다.
  // 논문 정보보다 먼저 열린 자식 탭(정보는 페이지가 뜬 뒤 0.5~4초에 온다)을 놓치지 않도록, 관계없는 기록도
  // TAB_GRAPH_GRACE_MS 동안은 둔다. 2분은 2.10b 전에 webNavigation 이동 기록을 두던 시간과 같다.
  // 닫힌 부모 탭의 계보는 이미 지워졌어도 그 논문 정보는 자식이 남아 있는 동안 pendingContexts에 남으므로(applyTabRemovalToState),
  // 관련 여부는 계보가 아니라 논문 정보 목록으로 판단한다.
  function contextTabIds() {
    const ids = new Set();
    for (const entry of pendingContexts.concat(pageContexts)) {
      if (entry && validTabId(entry.tabId)) ids.add(entry.tabId);
    }
    return ids;
  }

  function relatedToContext(tabId, ids, parents) {
    let current = tabId;
    for (let depth = 0; depth <= MAX_LINEAGE_DEPTH && validTabId(current); depth++) {
      if (ids.has(current)) return true;
      const link = parents[String(current)];
      current = link ? link.parent : -1;
    }
    return false;
  }

  function pruneTabGraph(now) {
    const currentTime = Number(now) || Date.now();
    const ids = contextTabIds();
    const parents = tabParents;
    const keep = (map) =>
      Object.fromEntries(
        Object.entries(map)
          .filter(([tabId, value]) => {
            if (!value || currentTime - value.at >= TAB_GRAPH_TTL_MS) return false;
            return currentTime - value.at < TAB_GRAPH_GRACE_MS || relatedToContext(Number(tabId), ids, parents);
          })
          .sort((a, b) => b[1].at - a[1].at)
          .slice(0, MAX_TAB_GRAPH_ENTRIES),
      );
    tabParents = keep(tabParents);
    tabTops = keep(tabTops);
  }

  function writeContextsToStorage() {
    const area = contextArea();
    if (!area) {
      return;
    }
    if (graphPersistTimer) {
      clearTimeout(graphPersistTimer);
      graphPersistTimer = null;
    }
    pruneTabGraph(Date.now());
    area.set(
      {
        [RECENT_CONTEXTS_STORAGE_KEY]: pendingContexts,
        [PAGE_CONTEXTS_STORAGE_KEY]: pageContexts,
        [TAB_GRAPH_STORAGE_KEY]: { parents: tabParents, tops: tabTops },
      },
      () => {
        consumeLastError();
      },
    );
  }

  function persistContexts() {
    const area = contextArea();
    if (!area) {
      return;
    }
    // 서비스 워커가 막 깨어나 비동기 복원(restoreContexts)이 끝나기 전에 빈 메모리 상태로
    // 덮어쓰면 기존 탭들의 서지 컨텍스트와 탭 계보가 유실된다. 복원 완료 뒤에 병합 저장한다.
    if (!contextsRestored && typeof area.get === 'function') {
      needsPersistAfterRestore = true;
      restoreContexts();
      return;
    }
    writeContextsToStorage();
  }

  // 2.12(PLAN.md S11): 탭이 열리거나 주소가 바뀔 때마다 전체 상태를 다시 쓰지 않는다. 탭 계보만 바뀐 것은
  // 잠깐 모았다가 한 번 쓴다. 논문 정보·팝업 정보·탭 닫힘은 바로 쓰고, 그때 탭 계보도 함께 쓰이므로 대기 중인 쓰기는 취소한다.
  // 저장은 persistContexts를 거쳐 워커 기동 직후의 복원 보호를 그대로 받는다.
  function persistTabGraphSoon() {
    if (graphPersistTimer) return;
    graphPersistTimer = setTimeout(() => {
      graphPersistTimer = null;
      persistContexts();
    }, TAB_GRAPH_PERSIST_DELAY_MS);
  }

  function persistDiagnostics() {
    if (!hasChromeApi(['storage', 'local', 'set'])) {
      return;
    }
    chrome.storage.local.set(
      {
        [constants.DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]: recentDiagnostics,
      },
      () => {
        consumeLastError();
      },
    );
  }

  function loadDiagnosticsEnabled(callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (!hasChromeApi(['storage', 'local', 'get'])) {
      done(diagnosticsEnabled);
      return;
    }
    chrome.storage.local.get(constants.DIAGNOSTICS_ENABLED_STORAGE_KEY, (result) => {
      diagnosticsEnabled = Boolean(result && result[constants.DIAGNOSTICS_ENABLED_STORAGE_KEY]);
      done(diagnosticsEnabled);
    });
  }

  function setDiagnosticsEnabled(enabled, callback) {
    diagnosticsEnabled = Boolean(enabled);
    if (!diagnosticsEnabled) {
      recentDiagnostics = [];
    }
    if (!hasChromeApi(['storage', 'local', 'set'])) {
      if (typeof callback === 'function') callback(diagnosticsEnabled);
      return;
    }
    chrome.storage.local.set(
      {
        [constants.DIAGNOSTICS_ENABLED_STORAGE_KEY]: diagnosticsEnabled,
        [constants.DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]: recentDiagnostics,
      },
      () => {
        consumeLastError();
        if (typeof callback === 'function') callback(diagnosticsEnabled);
      },
    );
  }

  function applyTabRemovalToState(tabId) {
    delete tabTops[String(tabId)];
    delete tabParents[String(tabId)];
    const hasLiveChild = Object.values(tabParents).some((link) => link && link.parent === tabId);
    if (!hasLiveChild) {
      pendingContexts = pendingContexts.filter((entry) => !entry || entry.tabId !== tabId);
    }
    pageContexts = pageContexts.filter((entry) => !entry || entry.tabId !== tabId);
  }

  function restoreContexts(callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    const area = contextArea();
    if (!area || typeof area.get !== 'function') {
      contextsRestored = true;
      done();
      return;
    }
    restoreCallbacks.push(done);
    if (restoreInFlight) {
      return;
    }
    restoreInFlight = true;
    area.get([RECENT_CONTEXTS_STORAGE_KEY, PAGE_CONTEXTS_STORAGE_KEY, TAB_GRAPH_STORAGE_KEY], (result) => {
      consumeLastError();
      const graph = result && result[TAB_GRAPH_STORAGE_KEY];
      if (graph && typeof graph === 'object') {
        // 메모리에 있는 최신 관계가 저장본보다 우선한다.
        tabParents = Object.assign({}, graph.parents || {}, tabParents);
        tabTops = Object.assign({}, graph.tops || {}, tabTops);
        // 2.10b 전 저장본의 graph.navigations(webNavigation 이동 기록)는 읽지 않는다. 다음 저장 때 사라진다.
        // 정리(pruneTabGraph)는 아래에서 논문 정보까지 되살린 뒤에 한다. 관련 여부를 논문 정보로 보기 때문이다.
      }
      const stored =
        result && Array.isArray(result[RECENT_CONTEXTS_STORAGE_KEY]) ? result[RECENT_CONTEXTS_STORAGE_KEY] : [];
      if (stored.length) {
        const key = (entry) =>
          JSON.stringify([
            entry.tabId,
            entry.frameId,
            entry.context && entry.context.pageUrl,
            entry.context && entry.context.downloadUrl,
            entry.context && entry.context.capturedAt,
          ]);
        pendingContexts = capContexts(
          Array.from(new Map(stored.concat(pendingContexts).map((entry) => [key(entry), entry])).values()),
        );
      }
      const storedPages =
        result && Array.isArray(result[PAGE_CONTEXTS_STORAGE_KEY]) ? result[PAGE_CONTEXTS_STORAGE_KEY] : [];
      pageContexts = capContexts(
        Array.from(
          new Map(storedPages.concat(pageContexts).map((entry) => [`${entry.tabId}:${entry.frameId}`, entry])).values(),
        ),
      );
      if (forgottenTabsDuringRestore.size) {
        forgottenTabsDuringRestore.forEach(applyTabRemovalToState);
        forgottenTabsDuringRestore.clear();
      }
      cleanupContexts(Date.now());
      pageContexts = pageContexts.filter(
        (entry) => entry.context && Date.now() - entry.context.capturedAt < constants.CONTEXT_TTL_MS,
      );
      pruneTabGraph(Date.now());
      contextsRestored = true;
      restoreInFlight = false;
      if (needsPersistAfterRestore) {
        needsPersistAfterRestore = false;
        writeContextsToStorage();
      }
      const callbacks = restoreCallbacks.splice(0);
      callbacks.forEach((fn) => fn());
    });
  }

  function loadDiagnostics(callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (!diagnosticsEnabled) {
      done([]);
      return;
    }
    if (!hasChromeApi(['storage', 'local', 'get'])) {
      done(recentDiagnostics.slice());
      return;
    }
    chrome.storage.local.get(constants.DOWNLOAD_DIAGNOSTICS_STORAGE_KEY, (result) => {
      const stored =
        result && Array.isArray(result[constants.DOWNLOAD_DIAGNOSTICS_STORAGE_KEY])
          ? result[constants.DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]
          : [];
      if (stored.length) {
        recentDiagnostics = stored.slice(0, constants.MAX_DOWNLOAD_DIAGNOSTICS || 20);
      }
      done(recentDiagnostics.slice());
    });
  }

  function clearDownloadDiagnostics(callback) {
    recentDiagnostics = [];
    if (!hasChromeApi(['storage', 'local', 'set'])) {
      if (typeof callback === 'function') callback();
      return;
    }
    chrome.storage.local.set(
      {
        [constants.DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]: [],
      },
      () => {
        consumeLastError();
        if (typeof callback === 'function') callback();
      },
    );
  }

  function normalizeUrl(value) {
    try {
      return decodeURIComponent(String(value || ''));
    } catch (_error) {
      return String(value || '');
    }
  }

  function basename(value) {
    return filenameModule.filenameFromUrl(value || '');
  }

  function hostnameOf(value) {
    try {
      return new URL(String(value || '')).hostname.toLowerCase();
    } catch (_error) {
      return '';
    }
  }

  function downloadValues(downloadItem) {
    return [
      downloadItem && downloadItem.url,
      downloadItem && downloadItem.finalUrl,
      downloadItem && downloadItem.referrer,
      downloadItem && downloadItem.tabUrl,
      downloadItem && downloadItem.filename,
    ].filter(Boolean);
  }

  function truncateDiagnosticValue(value, maxLength) {
    const text = String(value || '');
    const max = maxLength || 240;
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
  }

  function downloadItemSummary(downloadItem) {
    return {
      id: downloadItem && downloadItem.id,
      tabId: downloadItem && downloadItem.tabId,
      url: truncateDiagnosticValue(downloadItem && downloadItem.url),
      finalUrl: truncateDiagnosticValue(downloadItem && downloadItem.finalUrl),
      referrer: truncateDiagnosticValue(downloadItem && downloadItem.referrer),
      tabUrl: truncateDiagnosticValue(downloadItem && downloadItem.tabUrl),
      filename: truncateDiagnosticValue(downloadItem && downloadItem.filename, 180),
      byExtensionName: truncateDiagnosticValue(downloadItem && downloadItem.byExtensionName, 120),
    };
  }

  function metadataSummary(metadata) {
    return {
      source: truncateDiagnosticValue(metadata && metadata.source, 80),
      titleMain: truncateDiagnosticValue(metadata && metadata.titleMain, 180),
      authors: Array.isArray(metadata && metadata.authors)
        ? metadata.authors.slice(0, 4).map((name) => truncateDiagnosticValue(name, 60))
        : [],
      year: truncateDiagnosticValue(metadata && metadata.year, 20),
      journalName: truncateDiagnosticValue(metadata && metadata.journalName, 120),
      publisher: truncateDiagnosticValue(metadata && metadata.publisher, 120),
    };
  }

  function contextDiagnosticSummary(entry, score) {
    if (!entry || !entry.context) {
      return null;
    }
    return {
      tabId: entry.tabId,
      frameId: entry.frameId,
      score,
      pageUrl: truncateDiagnosticValue(entry.context.pageUrl),
      downloadUrl: truncateDiagnosticValue(entry.context.downloadUrl),
      contextId: extractPaperId(entry.context.pageUrl) || extractPaperId(entry.context.downloadUrl),
      metadata: metadataSummary(entry.context.metadata),
    };
  }

  function skipReason(downloadItem) {
    if (settingsCache.enabled === false) {
      return 'disabled';
    }
    if (isBlacklistedDownload(downloadItem)) {
      return 'blacklisted';
    }
    if (!downloadValues(downloadItem).some((value) => constants.isAcademicSite(value))) {
      return 'not-academic';
    }
    return 'not-candidate';
  }

  function recordDownloadDiagnostic(detail) {
    if (!diagnosticsEnabled) {
      return null;
    }
    const downloadItem = detail && detail.downloadItem;
    const entry = detail && detail.entry;
    const match = (detail && detail.match) || (entry && entry.diagnosticMatch) || null;
    const itemId = downloadItem
      ? extractPaperId(downloadItem.finalUrl || downloadItem.url || '') ||
        extractPaperId(downloadItem.referrer || downloadItem.tabUrl || '')
      : '';
    const diagnostic = {
      capturedAt: Date.now(),
      status: (detail && detail.status) || 'unknown',
      reason: (detail && detail.reason) || '',
      download: downloadItemSummary(downloadItem),
      itemId,
      match,
      context: contextDiagnosticSummary(entry, match && match.score),
      suggestedFilename: truncateDiagnosticValue(detail && detail.suggestedFilename, 220),
      contextCount: pendingContexts.length,
    };
    recentDiagnostics.unshift(diagnostic);
    recentDiagnostics = recentDiagnostics.slice(0, constants.MAX_DOWNLOAD_DIAGNOSTICS || 20);
    persistDiagnostics();
    return diagnostic;
  }

  function isBlacklistedDownload(downloadItem) {
    if (!downloadItem || !constants || typeof constants.isBlacklistedSite !== 'function') {
      return false;
    }
    if (downloadValues(downloadItem).some((value) => constants.isBlacklistedSite(value))) {
      return true;
    }
    const extensionName = String(downloadItem.byExtensionName || '');
    return /국가유산\s*보고서\s*파일명\s*정리|archreport/i.test(extensionName);
  }

  function downloadUrlMatches(contextUrl, itemUrl) {
    if (itemUrl === contextUrl) return true;
    try {
      const context = new URL(contextUrl);
      const item = new URL(itemUrl);
      return context.origin === item.origin && context.pathname.length > 1 && itemUrl.startsWith(contextUrl);
    } catch (_error) {
      return false;
    }
  }

  function hasExplicitContextMatch(context, item) {
    if (!context || !item) return false;
    const same = constants.sitePolicy.sameUrl;
    return (
      [item.url, item.finalUrl].some((url) => same(context.downloadUrl, url)) ||
      [item.referrer, item.tabUrl].some((url) => same(context.pageUrl, url))
    );
  }

  function isTrustedPaperContext(context) {
    return (
      context &&
      !constants.isBlacklistedSite(context.pageUrl) &&
      (constants.isKnownAcademicSite(context.pageUrl) || context.scholarly === true) &&
      hasContextMetadata(context) &&
      Boolean(context.metadata.titleMain)
    );
  }

  function isPotentialPaperDownload(downloadItem) {
    if (!downloadItem || isBlacklistedDownload(downloadItem)) {
      return false;
    }
    // 팝업의 .bib/.ris 내보내기처럼 우리가 직접 시작한 다운로드에는 개입하지 않는다.
    // 이름은 이미 그쪽에서 정했고, 여기서 다시 논문 파일명을 씌우면 확장자가 어긋난다.
    const ownId = typeof chrome !== 'undefined' && chrome.runtime ? chrome.runtime.id : '';
    if (ownId && downloadItem.byExtensionId === ownId) {
      return false;
    }
    // 2.9(PLAN.md S7): 문서(.pdf 등)일 때만 개입한다. .ris·.csv·이미지는 건드리지 않는다.
    // 형식을 알 수 없으면(이름에 확장자가 없고 MIME도 octet-stream 등) 등록 사이트의 다운로드일 때만 개입한다(.pdf가 붙는다).
    if (
      !typeAllowsRename(downloadItem, () =>
        downloadValues(downloadItem).some((value) => constants.isAcademicSite(value)),
      )
    ) {
      return false;
    }
    return (
      Boolean(
        constants &&
        typeof constants.isAcademicSite === 'function' &&
        downloadValues(downloadItem).some((value) => constants.isAcademicSite(value)),
      ) ||
      pendingContexts.some(
        (entry) => isTrustedPaperContext(entry.context) && hasExplicitContextMatch(entry.context, downloadItem),
      ) ||
      // 학교 프록시나 출판사 서버처럼 처음 보는 호스트라도, 논문 페이지(또는 그 페이지가 연
      // 뷰어 탭)에서 받은 문서 파일이면 논문으로 본다.
      (isDocumentDownload(downloadItem) && hasRelatedTrustedContext(downloadItem))
    );
  }

  function sameKnownPaperHost(left, right) {
    const leftHost = hostnameOf(constants.sitePolicy.academicSourceUrl(left));
    const rightHost = hostnameOf(constants.sitePolicy.academicSourceUrl(right));
    if (!leftHost || !rightHost) {
      return false;
    }
    const knownHosts = constants.KNOWN_HOST_PATTERNS || [];
    return knownHosts.some((pattern) => pattern.test(leftHost) && pattern.test(rightHost));
  }

  function isLikelyViewerDownload(downloadItem) {
    const text = normalizeUrl(downloadValues(downloadItem).join(' '));
    return /(?:viewer|view|download|down|file|pdf|riss|kci|원문|다운로드)/i.test(text);
  }

  // 2.4: 콘텐츠 스크립트도 쓰도록 metadata.ts로 옮겼다(본문 그대로).
  function extractDcollectionId(urlText) {
    return metadataModule.extractDcollectionId(urlText);
  }

  function extractPaperId(urlText) {
    if (!urlText) {
      return '';
    }
    const dcollectionId = extractDcollectionId(urlText);
    if (dcollectionId) {
      return `dcollection:${dcollectionId}`;
    }
    try {
      const parsed = new URL(urlText);
      // RISS의 p_mat_type은 자료 유형 코드(학술지논문·학위논문 등)라 논문을 구분하지 못한다.
      // control_no가 RISS의 실제 논문 번호다.
      const keys = [
        'control_no',
        'controlNo',
        'cn',
        'artiId',
        'key',
        'nodeId',
        'artId',
        'articleId',
        'sItemId',
        'streamdocsId',
        'docId',
        'thesisId',
        'articleSeq',
      ];
      // KCI처럼 "sereArticleSearchBean.artiId" 형태로 감싼 이름도 같은 ID로 본다.
      const params = new Map();
      for (const [name, value] of parsed.searchParams.entries()) {
        const shortName = String(name).split('.').pop().toLowerCase();
        if (value && !params.has(shortName)) params.set(shortName, value);
      }
      for (const key of keys) {
        const val = params.get(key.toLowerCase());
        if (val) {
          return `${key}:${val}`;
        }
      }
      const earticleMatch = parsed.pathname.match(/\/Article\/([A-Za-z0-9]+)/i);
      if (earticleMatch) {
        return `earticle:${earticleMatch[1]}`;
      }
      const scholarMatch = parsed.pathname.match(/\/article\/detail\/([A-Za-z0-9]+)/i);
      if (scholarMatch) {
        return `scholar:${scholarMatch[1]}`;
      }
    } catch (_error) {
      const match = urlText.match(/(?:control_no|cn|artiId|key|nodeId|sItemId|streamdocsId)[=;:'"]+([A-Za-z0-9_-]+)/i);
      if (match) {
        return match[1];
      }
    }
    return '';
  }

  // 2.4(PLAN.md S3): 서비스 워커가 dCollection 상세 페이지를 쿠키를 실어 가져와 정규식으로 파싱하던 마지막 수단을
  // 지웠다. 같은 일을 dCollection 페이지의 콘텐츠 스크립트가 다운로드 버튼을 누를 때 같은 출처로 미리 한다
  // (content-core.ts의 enrichDcollectionContextFromDetail).

  // 다운로드 시점에 "지금 사용자가 보고 있는 창/탭"을 확인한다.
  // tabId가 -1인 다운로드(팝업 창, window.open으로 연 원문 뷰어)에서는 sameTab 가산점이
  // 통째로 빠지기 때문에, 이 정보가 없으면 다른 창에 열어둔 논문 이름이 넘어올 수 있다.
  function collectFocusInfo(callback) {
    // onDeterminingFilename은 suggest()를 부를 때까지 다운로드를 붙잡는다.
    // 콜백이 오지 않는 상황에서 다운로드가 멈추지 않도록, 한 번만 진행하고
    // 짧은 상한을 둔 뒤에는 포커스 정보 없이(기존 동작으로) 이어간다.
    let settled = false;
    const done = (info) => {
      if (settled) {
        return;
      }
      settled = true;
      callback(info || null);
    };
    if (!hasChromeApi(['tabs', 'query'])) {
      done(null);
      return;
    }
    setTimeout(() => done(null), FOCUS_INFO_TIMEOUT_MS);
    try {
      chrome.tabs.query({ active: true }, (tabs) => {
        consumeLastError();
        const activeTabs = Array.isArray(tabs) ? tabs : [];
        const activeTabIds = activeTabs.map((tab) => tab && tab.id).filter((id) => Number.isInteger(id) && id >= 0);
        if (!hasChromeApi(['windows', 'getLastFocused'])) {
          done({ activeTabIds, focusedTabId: -1 });
          return;
        }
        chrome.windows.getLastFocused({}, (focusedWindow) => {
          consumeLastError();
          const focusedWindowId = focusedWindow && Number.isInteger(focusedWindow.id) ? focusedWindow.id : -1;
          const focusedTab = activeTabs.find((tab) => tab && tab.windowId === focusedWindowId);
          done({
            activeTabIds,
            focusedTabId: focusedTab && Number.isInteger(focusedTab.id) ? focusedTab.id : -1,
          });
        });
      });
    } catch (_error) {
      done(null);
    }
  }

  // 저신뢰 폴백은 지금 보고 있는 창의 활성 탭에서 온 컨텍스트만 쓴다.
  // 탭 정보를 못 얻었거나(포커스 정보 없음) 탭에 매이지 않은 컨텍스트는 기존대로 허용해
  // 예기치 못한 회귀를 만들지 않는다.
  function isActiveTabEntry(entry, focusInfo) {
    if (!focusInfo || !Array.isArray(focusInfo.activeTabIds)) {
      return true;
    }
    const tabId = entry && entry.tabId;
    if (!Number.isInteger(tabId) || tabId < 0) {
      return true;
    }
    return focusInfo.activeTabIds.includes(tabId);
  }

  function validTabId(value) {
    return Number.isInteger(value) && value >= 0;
  }

  function recordTabParent(childTabId, parentTabId, at) {
    if (!validTabId(childTabId) || !validTabId(parentTabId) || childTabId === parentTabId) {
      return;
    }
    // 순환을 만들지 않는다.
    if (lineageLink(parentTabId, childTabId)) {
      return;
    }
    // 같은 관계를 다시 알려 와도(탭 정보에 openerTabId가 계속 남아 있다) 처음 열린 시각을 지킨다.
    const existing = tabParents[String(childTabId)];
    if (existing && existing.parent === parentTabId) {
      return;
    }
    tabParents[String(childTabId)] = { parent: parentTabId, at: Number(at) || Date.now() };
    pruneTabGraph(Date.now());
    persistTabGraphSoon();
  }

  function recordTabTop(tabId, url, at) {
    if (!validTabId(tabId) || !/^https?:/i.test(String(url || ''))) {
      return;
    }
    const previous = tabTops[String(tabId)];
    if (previous && constants.sitePolicy.sameUrl(previous.url, url)) {
      return;
    }
    // 탭이 처음 도착한 사이트를 기억해 둔다. 뷰어가 쪽을 넘기며 주소를 바꾸는 것(같은 사이트)과
    // 사용자가 다른 사이트로 옮겨 간 것(방황)을 구분하는 데 쓴다.
    const firstSite = previous && previous.firstSite ? previous.firstSite : siteKey(url);
    const firstUrl = previous && previous.firstUrl ? previous.firstUrl : String(url);
    tabTops[String(tabId)] = { url: String(url), at: Number(at) || Date.now(), firstSite, firstUrl };
    persistTabGraphSoon();
  }

  // 2.10b(PLAN.md S8.4 5번): tabs 권한이 없으면 등록·허용 사이트가 아닌 페이지의 주소가 보이지 않는다.
  // 그런 페이지가 탭에 다 뜨면(status complete인데 url이 없다) "허용 범위 밖의 페이지에 있다"고만 기록한다.
  // at은 주소가 보이던(또는 기록이 없던) 탭이 처음 숨은 페이지에 들어간 시각이다. 이미 숨은 페이지에 있던 탭은
  // at을 바꾸지 않는다: 다운로드 링크를 누를 때의 로딩이나 뷰어 안의 이동을 "한참 뒤에 뜬 페이지"로 보지 않기 위해서다.
  // firstSite·firstUrl은 그 전에 보였던 첫 주소를 이어받는다.
  function recordHiddenTop(tabId, at) {
    if (!validTabId(tabId)) {
      return;
    }
    const now = Number(at) || Date.now();
    const previous = tabTops[String(tabId)];
    tabTops[String(tabId)] = {
      url: '',
      hidden: true,
      at: previous && previous.hidden ? previous.at : now,
      firstSite: previous && previous.firstSite ? previous.firstSite : '',
      firstUrl: previous && previous.firstUrl ? previous.firstUrl : '',
    };
    // 팝업에 보여 줄 "지금 페이지 정보"는 그 탭이 떠난 페이지의 것이므로 비운다. 다운로드 매칭용 정보는 남긴다.
    // 서비스 워커가 이 이벤트로 막 깨어났으면 저장본이 아직 복원되지 않았다. 복원이 끝난 뒤에 지워야 저장본이 되살리지 않는다.
    restoreContexts(() => {
      const before = pageContexts.length;
      pageContexts = pageContexts.filter(
        (entry) => !entry || entry.tabId !== tabId || !entry.context || entry.context.capturedAt > now,
      );
      if (before !== pageContexts.length) persistContexts();
    });
    persistTabGraphSoon();
  }

  // childTabId에서 부모 쪽으로 올라가며 ancestorTabId를 찾는다.
  // 찾으면 { depth, at }을 돌려준다. at은 ancestor 바로 아래 탭이 열린 시각이다.
  function lineageLink(childTabId, ancestorTabId) {
    if (!validTabId(childTabId) || !validTabId(ancestorTabId) || childTabId === ancestorTabId) {
      return null;
    }
    let current = childTabId;
    for (let depth = 1; depth <= MAX_LINEAGE_DEPTH; depth++) {
      const link = tabParents[String(current)];
      if (!link || !validTabId(link.parent)) {
        return null;
      }
      if (link.parent === ancestorTabId) {
        return { depth, at: link.at };
      }
      current = link.parent;
    }
    return null;
  }

  function keyedPaperIdParts(value) {
    const id = String(value || '');
    const index = id.indexOf(':');
    return index > 0 ? { key: id.slice(0, index).toLowerCase(), value: id.slice(index + 1) } : null;
  }

  // 같은 종류의 논문 ID가 서로 다르면 확실히 다른 논문이다.
  // (dCollection의 sItemId/streamdocsId처럼 서로 다른 ID 체계는 비교하지 않는다.)
  function conflictingPaperIds(itemId, contextId) {
    const left = keyedPaperIdParts(itemId);
    const right = keyedPaperIdParts(contextId);
    return Boolean(left && right && left.key === right.key && left.key !== 'dcollection' && left.value !== right.value);
  }

  // 같은 탭이 그 컨텍스트를 담은 뒤 다른 페이지로 옮겨 갔고, 다운로드가 그 새 페이지에서
  // 시작됐다면(referrer가 탭의 현재 주소) 예전 논문 정보는 이 다운로드와 무관하다.
  function navigatedAwayFrom(entry, downloadItem) {
    if (!entry || !entry.context || !downloadItem || !validTabId(downloadItem.tabId)) {
      return false;
    }
    const top = tabTops[String(downloadItem.tabId)];
    const referrer = downloadItem.referrer || '';
    const same = constants.sitePolicy.sameUrl;
    if (!top || entry.context.capturedAt >= top.at || same(top.url, entry.context.pageUrl)) {
      return false;
    }
    // 2.10b: 컨텍스트를 담은 뒤 탭이 주소가 보이지 않는 페이지로 옮겨 갔다. 다운로드가 그 논문 페이지나
    // 학술 사이트에서 시작된 것이 아니면 예전 논문과 무관하다고 본다(출처를 모르면 옮겨 간 쪽으로 본다).
    if (top.hidden) {
      return !(referrer && (same(referrer, entry.context.pageUrl) || constants.isAcademicSite(referrer)));
    }
    // 탭이 그 PDF 자체를 띄우고 있다(상세페이지 → PDF로 이동 → 저장). 이건 같은 논문이다.
    if (same(top.url, downloadItem.url) || same(top.url, downloadItem.finalUrl)) {
      return false;
    }
    if (referrer) {
      return same(referrer, top.url);
    }
    // 출처가 비어 있으면, 탭이 다른 사이트로 옮겨 갔는지로 판단한다.
    return siteKey(top.url) !== siteKey(entry.context.pageUrl) && !constants.isAcademicSite(top.url);
  }

  // 크롬의 DownloadItem에는 탭 ID가 없다. 다운로드가 어느 탭에서 시작됐는지 알아낸다.
  //   1) referrer(다운로드를 시작한 페이지)가 지금 어느 탭의 주소이거나, 어느 탭에서 담은 페이지인가
  //   2) 그 PDF를 띄워 둔 탭이 있는가(PDF 뷰어에서 저장)
  // 탭 주소는 등록·허용 사이트에서만 보인다(2.10b, tabs 권한 없음). 2.10b 전에는 webNavigation으로 "다운로드 주소로
  // 막 이동한 탭"도 찾았지만 권한을 빼며 없앴다. 그런 다운로드는 컨텍스트의 주소·논문 ID 일치로 짝짓는다.
  function resolveDownloadTabId(downloadItem) {
    if (!downloadItem) return -1;
    if (validTabId(downloadItem.tabId)) return downloadItem.tabId;
    const same = constants.sitePolicy.sameUrl;
    const newest = (list) => list.sort((a, b) => b.at - a.at)[0];
    const referrer = downloadItem.referrer || '';
    if (referrer) {
      const byTop = newest(
        Object.entries(tabTops)
          .filter(([, top]) => top && same(top.url, referrer))
          .map(([tabId, top]) => ({ tabId: Number(tabId), at: top.at })),
      );
      if (byTop) return byTop.tabId;
      const byContext = newest(
        pendingContexts
          .concat(pageContexts)
          .filter((entry) => entry && entry.context && validTabId(entry.tabId) && same(entry.context.pageUrl, referrer))
          .map((entry) => ({ tabId: entry.tabId, at: entry.context.capturedAt })),
      );
      if (byContext) return byContext.tabId;
    }
    const urls = [downloadItem.url, downloadItem.finalUrl].filter(Boolean);
    const byViewer = newest(
      Object.entries(tabTops)
        .filter(([, top]) => top && urls.some((url) => same(top.url, url)))
        .map(([tabId, top]) => ({ tabId: Number(tabId), at: top.at })),
    );
    return byViewer ? byViewer.tabId : -1;
  }

  function withResolvedTab(downloadItem) {
    if (!downloadItem || validTabId(downloadItem.tabId)) return downloadItem;
    const tabId = resolveDownloadTabId(downloadItem);
    return validTabId(tabId) ? Object.assign({}, downloadItem, { tabId, tabIdResolved: true }) : downloadItem;
  }

  // 2.10b(PLAN.md S8.4 2번): 다운로드를 시작한 페이지의 주소가 보이지 않으면(허용하지 않은 뷰어 등)
  // referrer로 탭을 찾을 수 없다. 그때는 다운로드 순간 사용자가 보고 있는 탭을 그 탭으로 본다. 단 다음이 모두 맞을 때만:
  // - 다운로드에 referrer가 있다(어느 페이지에서 시작했는지 모르면 활성 탭만으로 정하지 않는다)
  // - 그 탭이 주소가 보이지 않는 페이지에 있다는 기록이 있다. 주소가 보이는 탭이었다면 referrer로 찾았을 것이다.
  function withFocusedTab(downloadItem, focusInfo) {
    if (!downloadItem || validTabId(downloadItem.tabId) || !downloadItem.referrer) return downloadItem;
    const tabId = focusInfo && focusInfo.focusedTabId;
    if (!validTabId(tabId)) return downloadItem;
    const top = tabTops[String(tabId)];
    if (!top || !top.hidden) return downloadItem;
    return Object.assign({}, downloadItem, { tabId, tabIdResolved: true, tabIdFromFocus: true });
  }

  // 지금 보고 있는 탭으로 다운로드의 탭을 정해야 할 수도 있는가(포커스 조회를 문 앞에서 먼저 할지).
  function mayNeedFocusedTab(downloadItem) {
    return Boolean(
      downloadItem &&
      !validTabId(downloadItem.tabId) &&
      downloadItem.referrer &&
      isDocumentDownload(downloadItem) &&
      pendingContexts.some((entry) => entry && isTrustedPaperContext(entry.context)),
    );
  }

  const DOCUMENT_DOWNLOAD_PATTERN = /\.(?:pdf|hwp|hwpx|doc|docx|epub|djvu|zip)(?:$|[?#])/i;

  function isDocumentDownload(downloadItem) {
    if (!downloadItem) return false;
    if (/^application\/(?:x-)?pdf\b|hwp|msword|wordprocessingml|epub/i.test(String(downloadItem.mime || '')))
      return true;
    return (
      DOCUMENT_DOWNLOAD_PATTERN.test(String(downloadItem.filename || '')) ||
      DOCUMENT_DOWNLOAD_PATTERN.test(String(downloadItem.finalUrl || downloadItem.url || ''))
    );
  }

  function siteKey(value) {
    const host = hostnameOf(value);
    if (!host) return '';
    const labels = host.split('.');
    const secondLevel = labels[labels.length - 2] || '';
    const take =
      labels.length >= 3 && /^(?:ac|co|go|or|re|ne|pe|ed|es|hs|ms|kg|mil|com|net|org|edu|gov)$/i.test(secondLevel)
        ? 3
        : 2;
    return labels.slice(-take).join('.');
  }

  // 다운로드가 그 논문 페이지에서 시작됐다고 볼 수 있는가(같은 사이트에서 시작했거나 출처를 모름).
  function referrerFitsContext(entry, downloadItem) {
    const referrer = downloadItem && downloadItem.referrer;
    if (!referrer) return true;
    const pageUrl = entry && entry.context && entry.context.pageUrl;
    if (constants.sitePolicy.sameUrl(referrer, pageUrl)) return true;
    if (constants.isAcademicSite(referrer)) return true;
    const left = siteKey(referrer);
    return Boolean(left && left === siteKey(pageUrl));
  }

  // 새 탭이 열린 뒤 곧바로(리디렉션 포함) 도착한 페이지에서 받은 것인가. 자식 탭에서 한참 뒤
  // 다른 사이트로 옮겨 다니다 받은 파일까지 부모 논문 이름을 붙이지 않기 위한 조건이다.
  function childStayedOnViewer(downloadItem, link) {
    const top = tabTops[String(downloadItem && downloadItem.tabId)];
    if (!top || !link || top.at - link.at <= 15000) return true;
    // 2.10b: 주소가 보이지 않는 페이지가 한참 뒤에 떴다.
    // - 처음부터 주소가 보이지 않은 탭(허용하지 않은 뷰어)은 언제 열렸는지 알 수 없으므로(첫 로딩이 느릴 수 있다)
    //   시간으로 거르지 않고 뷰어 모양 판정(childLooksLikeViewer, referrer 기준)에 맡긴다.
    // - 주소가 보이던 탭이 나중에 숨은 페이지로 갔으면, 다운로드를 시작한 페이지가 학술 사이트일 때만 뷰어로 본다.
    if (top.hidden) {
      if (!top.firstUrl) return true;
      return Boolean(downloadItem.referrer && constants.isAcademicSite(downloadItem.referrer));
    }
    // 같은 사이트 안에서 주소만 바뀐 것(뷰어의 쪽 넘김 등)이거나 학술 사이트면 계속 뷰어로 본다.
    return siteKey(top.url) === top.firstSite || constants.isAcademicSite(top.url);
  }

  // 자식 탭이 부모 논문의 원문을 띄운 창으로 보이는가. 학술 사이트이거나, 부모와 같은 사이트이거나,
  // 주소가 뷰어·원문·PDF 모양일 때만 부모 논문 이름을 물려준다(아무 새 탭에나 붙이지 않도록).
  const VIEWER_LIKE_PATTERN =
    /view|viewer|pdf|down|original|orte|fulltext|full_text|full-text|원문|stream|ebook|doc|file|article|paper/i;

  function childLooksLikeViewer(downloadItem, entry) {
    const top = tabTops[String(downloadItem && downloadItem.tabId)];
    // 2.10b: 탭의 주소가 한 번도 보이지 않았으면(허용하지 않은 뷰어) 다운로드를 시작한 페이지 주소(referrer)로 판단한다.
    const first = (top && (top.firstUrl || top.url)) || (downloadItem && downloadItem.referrer) || '';
    if (!first) return true;
    if (
      constants.isAcademicSite(first) ||
      [downloadItem.url, downloadItem.finalUrl].some((url) => url && constants.isAcademicSite(url))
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
  function hasRelatedTrustedContext(downloadItem) {
    if (!downloadItem || !validTabId(downloadItem.tabId)) {
      return false;
    }
    return pendingContexts.some((entry) => {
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

  function contextScore(entry, downloadItem, now, focusInfo) {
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
      downloadItem.tabId >= 0 &&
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

    const itemId = extractPaperId(itemUrl) || extractPaperId(itemReferrer);
    const contextId = extractPaperId(pageUrl) || extractPaperId(contextUrl);
    if (itemId && contextId && itemId === contextId) {
      score += 12;
    } else if (conflictingPaperIds(extractPaperId(itemUrl), contextId)) {
      // 다운로드 URL이 다른 논문 ID를 가리키면 어떤 가산점으로도 이 정보를 쓰지 않는다.
      return -100;
    }

    if (sameTab) {
      score += 8;
    }
    if (lineageValid) {
      score += lineage.depth === 1 ? 8 : 6;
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
      } else if (age >= 0 && age < constants.CONTEXT_TTL_MS) {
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

  function contextAge(entry, now) {
    return now - (entry && entry.context ? entry.context.capturedAt : 0);
  }

  function isFreshContextEntry(entry, now) {
    const age = contextAge(entry, now);
    return age >= 0 && age <= OPENER_CONTEXT_COPY_WINDOW_MS;
  }

  function contextIdForEntry(entry) {
    if (!entry || !entry.context) {
      return '';
    }
    return extractPaperId(entry.context.pageUrl) || extractPaperId(entry.context.downloadUrl);
  }

  function itemIdForDownload(downloadItem) {
    return (
      extractPaperId((downloadItem && (downloadItem.finalUrl || downloadItem.url)) || '') ||
      extractPaperId((downloadItem && (downloadItem.referrer || downloadItem.tabUrl)) || '')
    );
  }

  function selectContextMatch(downloadItem, nowValue, focusInfo) {
    const now = Number(nowValue) || Date.now();
    cleanupContexts(now);
    let best = null;
    const knownAcademicDownload = downloadValues(downloadItem).some((value) => constants.isAcademicSite(value));
    const explicit = pendingContexts.filter(
      (entry) => isTrustedPaperContext(entry.context) && hasExplicitContextMatch(entry.context, downloadItem),
    );
    // The public download handler gates unknown hosts on an explicit match first.
    // Preserve legacy viewer matching for callers already carrying academic evidence.
    // 다운로드 주소가 다른 논문 ID를 가리키는 정보는 어떤 폴백에서도 후보가 아니다.
    const downloadPaperId = extractPaperId((downloadItem && (downloadItem.finalUrl || downloadItem.url)) || '');
    const candidates = (!knownAcademicDownload && explicit.length ? explicit : pendingContexts).filter(
      (entry) => !conflictingPaperIds(downloadPaperId, contextIdForEntry(entry)),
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
      const only = candidates[0];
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
            (!metadataModule ||
              typeof metadataModule.isUsableTitle !== 'function' ||
              metadataModule.isUsableTitle(title))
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

  function selectContextEntry(downloadItem, nowValue, focusInfo) {
    const match = selectContextMatch(downloadItem, nowValue, focusInfo);
    return match ? match.entry : null;
  }

  function chooseContextEntry(downloadItem, nowValue, focusInfo) {
    const match = selectContextMatch(downloadItem, nowValue, focusInfo);
    if (!match || !match.entry) {
      return null;
    }
    const bestEntry = match.entry;
    bestEntry.diagnosticMatch = {
      score: match.score,
      reason: match.reason,
      itemId: match.itemId,
      contextId: match.contextId,
    };
    // 원문 뷰어 팝업에서 재시도·부록 연속 다운로드를 지원하기 위해 컨텍스트를 즉시 삭제하지 않고
    // 소비 시각만 남긴다(탭 종료·페이지 이동·TTL 만료 시 정리되며, 저신뢰 시간 폴백 재사용만 막는다).
    bestEntry.consumedAt = Number(nowValue) || Date.now();
    persistContexts();
    return bestEntry;
  }

  function isRissSearchContext(entry) {
    const context = entry && entry.context;
    const source = context && (context.source || (context.metadata && context.metadata.source));
    const pageUrl = context && context.pageUrl;
    return source === constants.SOURCES.RISS && /\/search\/(?:Search|search|result|Result)/i.test(pageUrl || '');
  }

  function shouldWaitForRissEnrichment(entry, downloadItem, nowValue) {
    if (!entry || !isLikelyViewerDownload(downloadItem) || !isRissSearchContext(entry)) {
      return false;
    }
    const now = Number(nowValue) || Date.now();
    const age = contextAge(entry, now);
    return age >= 0 && age < 5000;
  }

  function chooseAfterRestore(downloadItem, callback, focusInfo) {
    const entry = chooseContextEntry(downloadItem, undefined, focusInfo);
    if (entry || !contextArea()) {
      callback(entry);
      return;
    }
    restoreContexts(() => {
      callback(chooseContextEntry(downloadItem, undefined, focusInfo));
    });
  }

  function rememberContext(context, sender) {
    if (!context || constants.isBlacklistedSite(context.pageUrl) || !hasContextMetadata(context)) {
      return;
    }
    const tabId = sender && sender.tab && Number.isInteger(sender.tab.id) ? sender.tab.id : -1;
    const frameId = sender && Number.isInteger(sender.frameId) ? sender.frameId : 0;
    const next = Object.assign({}, context, {
      capturedAt: Number(context.capturedAt) || Date.now(),
    });
    // 사이트 UI 문구(검색 결과, 메뉴 등)가 제목에 섞여 들어오면 파일명을 오염시키므로
    // 저장 시 제목만 무효화한다. 컨텍스트 자체는 탭/호스트 매칭과 RISS 보강 대기에 필요하다.
    if (
      next.metadata &&
      next.metadata.titleMain &&
      metadataModule &&
      typeof metadataModule.isUsableTitle === 'function' &&
      !metadataModule.isUsableTitle(next.metadata.titleMain)
    ) {
      next.metadata = Object.assign({}, next.metadata, { titleMain: '' });
    }
    const entry = { context: next, tabId, frameId };
    pendingContexts.push(entry);
    pageContexts = pageContexts.filter((page) => page.tabId !== tabId || page.frameId !== frameId);
    pageContexts.push(entry);
    pageContexts = capContexts(pageContexts);
    cleanupContexts(Date.now());
    persistContexts();
    enrichContextWithCrossref(entry);
  }

  function findContextEntry(downloadItem, callback, focusInfo) {
    if (isBlacklistedDownload(downloadItem)) {
      callback(null);
      return;
    }
    const finish = (entry) => callback(entry || null);
    const now = Date.now();
    const first = selectContextEntry(downloadItem, now, focusInfo);
    // B14(PLAN.md 8절): 페이지가 뜬 직후의 다운로드는 콘텐츠 스크립트의 정보(로드 뒤 0.5초, 클릭 때)보다 결정이 먼저
    // 올 수 있다. 학술 사이트의 문서 다운로드인데 맞는 정보가 아직 없으면 한 번 짧게(CONTEXT_SETTLE_DELAY_MS) 기다린다.
    const mayArriveLate =
      !first &&
      isDocumentDownload(downloadItem) &&
      downloadValues(downloadItem).some((value) => constants.isAcademicSite(value));
    if (mayArriveLate || shouldWaitForRissEnrichment(first, downloadItem, now)) {
      setTimeout(() => chooseAfterRestore(downloadItem, finish, focusInfo), constants.CONTEXT_SETTLE_DELAY_MS);
      return;
    }
    chooseAfterRestore(downloadItem, finish, focusInfo);
  }

  // 새 탭·팝업이 어느 탭에서 열렸는지 기록한다. 예전에는 부모 컨텍스트를 5초 안에만
  // 복사해 두었기 때문에, 상세페이지를 읽다가 원문보기를 누르면 이름이 안 바뀌었다.
  // 이제는 관계만 기록하고, 다운로드 순간에 계보를 따라 올라가 부모의 논문 정보를 찾는다.
  function handleTabRelation(tab) {
    if (!tab || !validTabId(tab.id)) {
      return;
    }
    if (validTabId(tab.openerTabId)) {
      recordTabParent(tab.id, tab.openerTabId, Date.now());
    }
  }

  // ── DOI 기반 Crossref 서지 보강 ──
  //
  // 사이트 셀렉터가 깨져 칸이 비어도 DOI만 있으면 서지를 복구할 수 있다.
  // 다운로드 시점이 아니라 컨텍스트를 담을 때(=상세페이지를 열 때) 미리 채워두므로
  // 다운로드가 네트워크를 기다리지 않는다.
  function contextNeedsCrossref(metadata) {
    if (!metadata || !metadata.doi) {
      return false;
    }
    return (
      !metadata.journalName ||
      !metadata.year ||
      !metadata.volume ||
      !metadata.pageFirst ||
      !Array.isArray(metadata.authors) ||
      !metadata.authors.length
    );
  }

  // Crossref 값으로 "비어 있는 칸만" 채운다.
  // 국내 논문은 Crossref에 영문 제목·영문 학술지명만 등록된 경우가 많아,
  // 사이트가 준 한글 값을 덮으면 오히려 나빠진다.
  function mergeCrossrefIntoMetadata(metadata, extra) {
    let changed = false;
    Object.entries(extra || {}).forEach(([key, value]) => {
      if (key === 'authors') {
        const hasAuthors = Array.isArray(metadata.authors) && metadata.authors.length;
        if (!hasAuthors && Array.isArray(value) && value.length) {
          metadata.authors = value;
          changed = true;
        }
        return;
      }
      if (value && !metadata[key]) {
        metadata[key] = value;
        changed = true;
      }
    });
    return changed;
  }

  // 컨텍스트는 페이지의 클릭마다 담기므로 같은 DOI를 반복 조회할 수 있다.
  // 공개 API에 대한 예의이자 낭비 방지 차원에서 최근 조회한 DOI는 건너뛴다.
  const crossrefQueriedDois = new Map();
  const CROSSREF_REQUERY_INTERVAL_MS = 10 * 60 * 1000;
  const CROSSREF_RESPONSE_MAX_BYTES = 1_000_000;

  function shouldQueryCrossref(doi, now) {
    const at = crossrefQueriedDois.get(doi);
    if (at && now - at < CROSSREF_REQUERY_INTERVAL_MS) {
      return false;
    }
    if (crossrefQueriedDois.size > 100) {
      crossrefQueriedDois.clear();
    }
    crossrefQueriedDois.set(doi, now);
    return true;
  }

  function enrichContextWithCrossref(entry) {
    if (settingsCache.useCrossref !== true || typeof fetch !== 'function') {
      return;
    }
    const metadata = entry && entry.context && entry.context.metadata;
    if (!contextNeedsCrossref(metadata) || !metadataModule || typeof metadataModule.parseCrossrefWork !== 'function') {
      return;
    }
    if (!shouldQueryCrossref(metadata.doi, Date.now())) {
      return;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), constants.CROSSREF_FETCH_TIMEOUT_MS) : null;
    const clearFetchTimeout = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
    // credentials를 보내지 않는다. 요청에 담기는 건 DOI뿐이다.
    fetch(`${constants.CROSSREF_API_BASE}${encodeURIComponent(metadata.doi)}`, {
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    })
      // 2.11: 응답 크기 상한(1MB)을 두고 읽는다. Crossref 작업 하나는 수십 KB다.
      .then((response) => (response && response.ok ? readBoundedText(response, CROSSREF_RESPONSE_MAX_BYTES) : null))
      .then((text) => {
        if (!text) return null;
        try {
          return JSON.parse(text);
        } catch (_error) {
          return null;
        }
      })
      .then((payload) => {
        clearFetchTimeout();
        if (!payload) {
          return;
        }
        if (mergeCrossrefIntoMetadata(metadata, metadataModule.parseCrossrefWork(payload))) {
          persistContexts();
        }
      })
      .catch(() => {
        clearFetchTimeout();
      });
  }

  // 닫힌 탭의 컨텍스트는 더 매칭될 이유가 없다. TTL(30분)을 기다리는 동안
  // 스토리지에 남아 진단 로그와 폴백 후보를 어지럽히므로 즉시 지운다.
  function forgetTabContexts(tabId) {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return;
    }
    if (!contextsRestored && restoreInFlight) {
      forgottenTabsDuringRestore.add(tabId);
    }
    // 이 탭이 연 뷰어 탭이 아직 열려 있으면, 그 탭의 다운로드를 위해 정보를 남겨 둔다
    // (TTL이 지나면 저절로 정리된다).
    applyTabRemovalToState(tabId);
    persistContexts();
  }

  function registerListeners() {
    if (!hasChromeApi(['runtime'])) {
      return;
    }

    chrome.runtime.onInstalled.addListener(() => {
      loadSettings();
      // 0.1.x는 수집한 논문 정보를 디스크(storage.local)에 남겼다. 이제는 session에만 두므로 옛 사본을 지운다.
      // 탭 계보도 예전에는 session이 없을 때 local로 갔으므로 함께 지운다.
      if (hasChromeApi(['storage', 'local', 'remove'])) {
        chrome.storage.local.remove(
          [RECENT_CONTEXTS_STORAGE_KEY, PAGE_CONTEXTS_STORAGE_KEY, TAB_GRAPH_STORAGE_KEY],
          () => consumeLastError(),
        );
      }
    });
    chrome.runtime.onStartup.addListener(() => loadSettings());
    loadSettings();
    loadDiagnosticsEnabled();
    restoreContexts();

    if (hasChromeApi(['tabs', 'onCreated'])) {
      chrome.tabs.onCreated.addListener(handleTabRelation);
    }
    // 2.10b(PLAN.md S8.4 1번): 출발 탭은 tabs.onCreated의 openerTabId로만 안다(webNavigation 권한 없음).
    // 크로미움 148에서 target=_blank, noopener, noreferrer, window.open 새 탭·새 창 모두 채워졌다(V9).
    // openerTabId는 onCreated 시점에만 믿을 수 있어(나중에 다시 읽으면 사라진다) 바로 기록한다.
    if (hasChromeApi(['tabs', 'onUpdated'])) {
      // 예전에는 탭이 로딩을 시작하면 그 탭의 논문 정보를 지웠다. 그런데 다운로드 링크를 누르는
      // 순간에도 탭은 로딩 상태가 되기 때문에, 클릭 정보가 먼저 도착하면 지워지고 늦게 도착하면
      // 살아남아 "됐다가 안 됐다가"의 주원인이 됐다. 이제는 지우지 않고 주소 이동 시각만 기록한다.
      chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
        if (changeInfo && changeInfo.url) {
          // 팝업에 보여줄 "지금 페이지 정보"만 비운다. 다운로드 매칭용 정보는 남긴다.
          const before = pageContexts.length;
          pageContexts = pageContexts.filter(
            (entry) =>
              !entry ||
              entry.tabId !== tabId ||
              constants.sitePolicy.sameUrl(entry.context && entry.context.pageUrl, changeInfo.url),
          );
          if (before !== pageContexts.length) persistContexts();
          recordTabTop(tabId, changeInfo.url, Date.now());
        } else if (changeInfo && changeInfo.status === 'complete' && tab && !tab.url) {
          // 2.10b: 허용 범위 밖의 페이지가 다 떴다(주소가 보이지 않는다). 링크를 누르는 순간의 loading으로는 판단하지 않는다.
          recordHiddenTop(tabId, Date.now());
        }
      });
    }
    if (hasChromeApi(['tabs', 'onRemoved'])) {
      chrome.tabs.onRemoved.addListener((tabId) => {
        forgetTabContexts(tabId);
      });
    }

    if (hasChromeApi(['storage', 'onChanged'])) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && changes[constants.DIAGNOSTICS_ENABLED_STORAGE_KEY]) {
          diagnosticsEnabled = Boolean(changes[constants.DIAGNOSTICS_ENABLED_STORAGE_KEY].newValue);
          if (!diagnosticsEnabled) {
            recentDiagnostics = [];
          }
          return;
        }
        if (areaName !== 'sync' || !changes[constants.SETTINGS_STORAGE_KEY]) {
          return;
        }
        settingsCache = filenameModule.safeSettings(changes[constants.SETTINGS_STORAGE_KEY].newValue);
        updateActionState(settingsCache);
      });
    }

    // onMessage와 onDeterminingFilename은 엔트리포인트가 한 곳에서 등록한다(src/entrypoints/background.ts).
    // onMessageExternal(공존 프로토콜)은 두 확장을 합치면서 없앴다.
  }

  function onMessage(message, sender, sendResponse) {
    // 1.13: 공존 프로토콜(coop.js)을 없애면서 COOP_STATUS 응답도 없앴다.
    if (message && message.type === constants.MESSAGES.DOWNLOAD_CONTEXT) {
      rememberContext(message.context, sender);
      return false;
    }
    if (message && message.type === constants.MESSAGES.GET_TAB_PAGE_INFO) {
      restoreContexts(() => {
        const entries = pageContexts.filter(
          (entry) => entry.tabId === message.tabId && isTrustedPaperContext(entry.context),
        );
        entries.sort((a, b) => b.context.capturedAt - a.context.capturedAt);
        sendResponse(
          entries.length
            ? { success: true, academic: true, metadata: entries[0].context.metadata }
            : { success: false },
        );
      });
      return true;
    }
    if (message && message.type === constants.MESSAGES.GET_DOWNLOAD_DIAGNOSTICS) {
      loadDiagnostics((diagnostics) => {
        sendResponse({ success: true, enabled: diagnosticsEnabled, diagnostics });
      });
      return true;
    }
    if (message && message.type === constants.MESSAGES.CLEAR_DOWNLOAD_DIAGNOSTICS) {
      clearDownloadDiagnostics(() => {
        sendResponse({ success: true, enabled: diagnosticsEnabled });
      });
      return true;
    }
    if (message && message.type === constants.MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED) {
      setDiagnosticsEnabled(message.enabled, (enabled) => {
        sendResponse({ success: true, enabled });
      });
      return true;
    }
    return false;
  }

  // 이 확장이 이 다운로드에 붙이고 싶은 이름을 정한다. callback({ filename, conflictAction } | undefined)
  // 같은 다운로드에 대해 coop.js가 한 번만 부른다(자기 리스너와 상대 확장의 문의가 결과를 공유).
  function decidePaperFilename(rawDownloadItem, callback) {
    let finished = false;
    let downloadItem = rawDownloadItem;
    const done = (suggestion) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      callback(suggestion);
    };
    // 저장소·포커스 조회가 응답하지 않아도 결정을 오래 붙잡지 않는다(coop.js의 결정 예산 3.5초 이내).
    const timeout = setTimeout(() => done(), 3300);
    if (isBlacklistedDownload(downloadItem)) {
      done();
      return;
    }
    try {
      loadSettings(() => {
        // 2.15(PLAN.md S15): 꺼져 있으면 설정 한 번만 읽고 답한다. 저장된 논문 정보(session)를 기다리지 않는다.
        if (settingsCache.enabled === false) {
          recordDownloadDiagnostic({ status: 'skipped', reason: 'disabled', downloadItem });
          done();
          return;
        }
        restoreContexts(() => {
          if (finished) return;
          downloadItem = withResolvedTab(rawDownloadItem);
          // 2.10b: 탭을 찾지 못한 문서 다운로드는 포커스 조회를 먼저 해 지금 보고 있는 탭을 다운로드의 탭으로 쓴다.
          // 포커스 조회는 원래도 결정 경로에 있던 대기(700ms 상한)라 새 대기가 아니다.
          const focusFirst = mayNeedFocusedTab(downloadItem);
          const afterFocus = (focusInfo) => {
            if (finished) return;
            downloadItem = withFocusedTab(downloadItem, focusInfo);
            if (focusFirst && !isPotentialPaperDownload(downloadItem)) {
              recordDownloadDiagnostic({ status: 'skipped', reason: skipReason(downloadItem), downloadItem });
              done();
              return;
            }
            findContextEntry(
              downloadItem,
              (entry) => {
                if (finished) return;
                if (settingsCache.enabled === false || !entry || !entry.context || !entry.context.metadata) {
                  recordDownloadDiagnostic({ status: 'no-context', reason: 'no-matching-metadata', downloadItem });
                  done();
                  return;
                }
                try {
                  const filename = renderDownloadFilename(entry, downloadItem);
                  recordDownloadDiagnostic({
                    status: 'renamed',
                    reason: (entry.diagnosticMatch && entry.diagnosticMatch.reason) || 'matched-context',
                    downloadItem,
                    entry,
                    suggestedFilename: filename,
                  });
                  done(filename ? { filename, conflictAction: 'uniquify' } : undefined);
                } catch (_error) {
                  done();
                }
              },
              focusInfo,
            );
          };
          if (focusFirst) {
            collectFocusInfo(afterFocus);
            return;
          }
          if (!isPotentialPaperDownload(downloadItem)) {
            recordDownloadDiagnostic({ status: 'skipped', reason: skipReason(downloadItem), downloadItem });
            done();
            return;
          }
          collectFocusInfo(afterFocus);
        });
      });
    } catch (_error) {
      done();
    }
  }

  return {
    _state: {
      get pendingContexts() {
        return pendingContexts;
      },
      get recentDiagnostics() {
        return recentDiagnostics;
      },
      reset() {
        pendingContexts = [];
        pageContexts = [];
        tabParents = {};
        tabTops = {};
        if (graphPersistTimer) clearTimeout(graphPersistTimer);
        graphPersistTimer = null;
        recentDiagnostics = [];
        diagnosticsEnabled = false;
        contextsRestored = false;
        restoreInFlight = false;
        restoreCallbacks = [];
        needsPersistAfterRestore = false;
        forgottenTabsDuringRestore = new Set();
        settingsCache = filenameModule.safeSettings();
      },
      setDiagnosticsEnabled(enabled) {
        diagnosticsEnabled = Boolean(enabled);
      },
      setSettings(settings) {
        settingsCache = filenameModule.safeSettings(settings);
      },
    },
    chooseContextEntry,
    decidePaperFilename,
    clearDownloadDiagnostics,
    cleanupContexts,
    contextScore,
    contextNeedsCrossref,
    enrichContextWithCrossref,
    mergeCrossrefIntoMetadata,
    shouldQueryCrossref,
    extractDcollectionId,
    extractPaperId,
    recordTabTop,
    recordHiddenTop,
    resolveDownloadTabId,
    withFocusedTab,
    findContextEntry,
    forgetTabContexts,
    handleTabRelation,
    hasContextMetadata,
    isBlacklistedDownload,
    isPotentialPaperDownload,
    loadDiagnostics,
    loadSettings,
    rememberContext,
    recordDownloadDiagnostic,
    restoreContexts,
    selectContextEntry,
    selectContextMatch,
    shouldWaitForRissEnrichment,
    updateActionState,
    registerListeners,
    onMessage,
    decide: decidePaperFilename,
  };
}
