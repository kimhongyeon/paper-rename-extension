// 보고서 쪽 서비스 워커 런타임: 상태 보존·설정·리스너 등록·파일명 결정 흐름·e-minwon 중계·메시지 처리 (PLAN.md 8.1).
// 원본: legacy-archreport/src/background.js → src/legacy/report/background-core.ts(1단계) → 여기(2.18, 타입을 붙여 옮김).
// 짝짓기는 core/match/report-match, ZIP 취소는 core/sites/modules/eminwon-zip에 있다. chrome.* 콜백 호출과
// hasChromeApi 검사는 6.9대로 그대로 둔다. 파일명 규칙은 3.12부터 core/format/filename을 쓴다.
import { capContexts } from '../match/context-cap';
import { createReportMatcher, reportDownloadValues as downloadValues } from '../match/report-match';
import { createEminwonZip, isZipDownload } from '../sites/modules/eminwon-zip';
import { typeAllowsRename } from '../download/document-type';
import { excavationTitle } from '../model/report-category';
import { reportLocations } from './report-location';
import { isSaneReportContext } from '../messaging/guard';
import { hostMatchesDomain } from '../sites/registry';
import { isRuntimeSettingsKey, loadRuntimeConfig, type RuntimeConfig } from '../config/runtime-settings';
import { REPORT_MESSAGES } from '../messaging/messages';
import { EMINWON_HOST, REPORT_SOURCES } from '../config/sources';
import { MAX_FILENAME_BYTES } from '../config/limits';
import { actionTitle, APP_NAMES, REPORT_ACTION_STATE } from '../config/app';
import { isReportSite, looksLikeAcademicSite, sameUrl } from '../sites/site-policy';
import { renderReportFilename } from '../format/filename';
import { reportFilenameFromUrl } from '../format/file-name-parts';
import { withDerivedContext } from '../format/report-context';
import { defaultRuntimeConfig } from '../config/runtime-settings';
import type { Template } from '../format/template';
import type { ChromeApi, ChromeMessageSender } from '../browser/chrome-api';
import type { ReportContext, ReportEntry } from '../match/report-match';
import type { TabSource, ZipItemLike } from '../sites/modules/eminwon-zip';

// 전역 chrome(테스트에서는 가짜 객체)을 부를 때 읽는다. 타입만 붙인다(2.18).
declare const chrome: ChromeApi;

/** 보고서 쪽이 쓰는 설정(통합 설정과 활성 프리셋에서 만든다, 3.10·3.12) */
interface ReportSettings {
  enabled: boolean;
  preset: Template;
  maxFilenameLength: number;
}

function reportSettingsFrom(config: RuntimeConfig): ReportSettings {
  return {
    enabled: config.settings.enabled.report,
    preset: config.presets.report,
    maxFilenameLength: config.settings.maxFilenameLength,
  };
}

const defaultReportSettings = (): ReportSettings => reportSettingsFrom(defaultRuntimeConfig());

/** 테스트가 넘기는 일부 값(예: { enabled: false })을 기본값 위에 얹는다 */
function withReportSettings(partial: unknown): ReportSettings {
  const next = defaultReportSettings();
  const value = (partial || {}) as Partial<ReportSettings>;
  if (typeof value.enabled === 'boolean') next.enabled = value.enabled;
  return next;
}

interface CreateReportBackgroundOptions {
  siteDisabled?: (url: unknown) => boolean;
  onEnabledChange?: (enabled: boolean) => void;
}
type DownloadItemLike = ZipItemLike & { byExtensionId?: string; byExtensionName?: string };

/**
 * @param options.onEnabledChange 주어지면 updateActionState가 툴바를 직접 바꾸지 않고 켜짐 여부만 알린다.
 *   통합 확장에서는 두 쪽의 상태를 합쳐 엔트리포인트가 툴바를 정한다(원본 테스트는 옵션 없이 원래 동작을 쓴다).
 */
export function createReportBackground(options: CreateReportBackgroundOptions = {}) {
  const MESSAGE_TYPE = REPORT_MESSAGES.DOWNLOAD_CONTEXT;
  const PAGE_READY_TYPE = REPORT_MESSAGES.PAGE_READY;
  const START_EMINWON_QUEUE_TYPE = REPORT_MESSAGES.START_EMINWON_QUEUE;
  const EMINWON_QUEUE_DOWNLOAD_STARTED_TYPE = REPORT_MESSAGES.EMINWON_QUEUE_DOWNLOAD_STARTED;
  const REPORT_METADATA_EXTRACTED_TYPE = REPORT_MESSAGES.REPORT_METADATA_EXTRACTED;
  const EMINWON_CONTEXT_REQUEST_TYPE = REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST;
  const EMINWON_GET_CONTEXTS_TYPE = REPORT_MESSAGES.EMINWON_GET_CONTEXTS;
  const EMINWON_RELAY_MAX_CONTEXTS = 50;
  const CONTEXT_TTL_MS = 30 * 60 * 1000;
  const DOWNLOAD_STATE_TTL_MS = 10 * 60 * 1000;
  const EMINWON_SOURCE = REPORT_SOURCES.EMINWON;
  const DOWNLOAD_DEBUG_PREFIX = '[archreport]';

  let settingsCache = defaultReportSettings();
  // 수집한 보고서 정보, 탭 출처, ZIP 다운로드 상태. 상태는 이 인스턴스가 갖고 core 모듈에 넘긴다(2.18).
  const reportState = {
    pendingContexts: [] as ReportEntry[],
    tabSources: {} as Record<string, TabSource>,
    zipDownloadStates: {} as Record<string, import('../sites/modules/eminwon-zip').ZipState>,
  };
  // e-minwon ZIP을 취소하고 순차 다운로드를 요청한다(core/sites/modules/eminwon-zip).
  const {
    hasEminwonUrl,
    tabSource,
    eminwonFrameIds,
    hasEminwonTabEvidence,
    isLikelyEminwonDownload,
    zipState,
    sendQueueMessage,
    requestEminwonQueue,
    maybeCancelEminwonZip,
    notifyEminwonQueueDownloadStarted,
  } = createEminwonZip(reportState, {
    eminwonHost: EMINWON_HOST,
    eminwonSource: EMINWON_SOURCE,
    startQueueType: START_EMINWON_QUEUE_TYPE,
    queueDownloadStartedType: EMINWON_QUEUE_DOWNLOAD_STARTED_TYPE,
    isEnabled: () => Boolean(settingsCache.enabled),
    cleanupContexts: (now) => cleanupContexts(now),
    debugWarn: (message, detail) => debugWarn(message, detail),
  });
  // 다운로드와 보고서 정보를 짝짓는 판정(core/match/report-match). 넘기는 함수들은 아래의 함수 선언이다.
  const { chooseContextEntry } = createReportMatcher(reportState, {
    contextTtlMs: CONTEXT_TTL_MS,
    eminwonSource: EMINWON_SOURCE,
    cleanupContexts: (now) => cleanupContexts(now),
    hasEminwonUrl,
    hasEminwonTabEvidence,
    filenameFromUrl: (value) => reportFilenameFromUrl(value),
  });
  let settingsLoaded = false;

  // Windows(NTFS)는 문자 수 제한(180자)이 먼저 걸리고, macOS(APFS)/리눅스(ext4 등)는
  // 255 UTF-8 바이트가 먼저 걸린다. 플랫폼에 맞춰 바이트 상한을 정한다.
  function detectFilenameByteLimit(): number {
    const cap = MAX_FILENAME_BYTES;
    try {
      if (typeof navigator === 'undefined') {
        return cap;
      }
      const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
      const platform = String(
        (nav.userAgentData && nav.userAgentData.platform) || navigator.platform || navigator.userAgent || '',
      );
      return /^win|windows/i.test(platform) ? 0 : cap;
    } catch (_error) {
      return cap;
    }
  }

  const filenameByteLimit = detectFilenameByteLimit();

  function hasChromeApi(path: string[]): boolean {
    let current: unknown = typeof chrome !== 'undefined' ? chrome : null;
    for (const key of path) {
      current = current && (current as Record<string, unknown>)[key];
    }
    return Boolean(current);
  }

  function debugWarn(message: string, detail: object) {
    if (typeof console === 'undefined' || !console.warn) {
      return;
    }
    console.warn(`${DOWNLOAD_DEBUG_PREFIX} ${message}`, detail);
  }

  function consumeLastError() {
    return typeof chrome !== 'undefined' && chrome.runtime ? chrome.runtime.lastError : null;
  }

  // ── 상태 보존 ──
  // 수집한 보고서 정보와 탭 출처를 storage.session에 둔다(브라우저를 닫으면 사라지고 디스크에 남지 않는다).
  const STATE_STORAGE_KEY = 'archReportDownloadState';
  let stateRestored = false;
  let stateRestoreWaiters: Array<() => void> = [];
  let needsPersistAfterRestore = false;
  let forgottenTabsDuringRestore = new Set<string>();

  function stateArea() {
    if (hasChromeApi(['storage', 'session', 'get'])) return chrome.storage.session;
    return null;
  }

  function writeStateToStorage() {
    const area = stateArea();
    if (!area) return;
    try {
      area.set(
        {
          [STATE_STORAGE_KEY]: { pendingContexts: reportState.pendingContexts, tabSources: reportState.tabSources },
        },
        () => consumeLastError(),
      );
    } catch (_error) {
      // 저장소가 없거나 닫힌 경우: 메모리 상태만으로 계속한다.
    }
  }

  function persistState() {
    const area = stateArea();
    if (!area) return;
    // 워커 기동 직후 비동기 restoreState()가 끝나기 전에 빈 메모리 상태로 덮어쓰지 않는다.
    if (!stateRestored) {
      needsPersistAfterRestore = true;
      restoreState();
      return;
    }
    writeStateToStorage();
  }

  function restoreState(callback?: () => void) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (stateRestored) {
      done();
      return;
    }
    stateRestoreWaiters.push(done);
    if (stateRestoreWaiters.length > 1) return;
    let settled = false;
    const finish = (restored: boolean) => {
      if (settled) return;
      settled = true;
      if (restored && forgottenTabsDuringRestore.size) {
        for (const tabIdKey of forgottenTabsDuringRestore) {
          delete reportState.tabSources[tabIdKey];
        }
        forgottenTabsDuringRestore.clear();
      }
      stateRestored = restored;
      if (restored && needsPersistAfterRestore) {
        needsPersistAfterRestore = false;
        writeStateToStorage();
      }
      const waiters = stateRestoreWaiters;
      stateRestoreWaiters = [];
      waiters.forEach((fn) => {
        try {
          fn();
        } catch (_error) {
          // 기다리던 쪽 하나의 오류가 다른 쪽의 복원 완료 알림을 막지 않게 한다.
        }
      });
    };
    const area = stateArea();
    if (!area) {
      finish(true);
      return;
    }
    // 저장소가 응답하지 않아도 다운로드를 붙잡고 있지 않도록 상한을 둔다.
    // 읽지 못한 상태에서는 저장본을 덮어쓰지 않고 다음 변경 때 다시 시도한다.
    const timer = setTimeout(() => finish(false), 1500);
    try {
      area.get(STATE_STORAGE_KEY, (result) => {
        const error = consumeLastError();
        if (settled) return;
        clearTimeout(timer);
        if (error) {
          finish(false);
          return;
        }
        const stored = (result && result[STATE_STORAGE_KEY]) as
          { pendingContexts?: ReportEntry[]; tabSources?: Record<string, TabSource> } | undefined;
        if (stored && !stateRestored) {
          const key = (entry: ReportEntry) =>
            JSON.stringify([
              entry.tabId,
              entry.frameId,
              entry.context && entry.context.downloadUrl,
              entry.context && entry.context.originalFilename,
              entry.context && entry.context.capturedAt,
            ]);
          const merged = new Map<string, ReportEntry>();
          (Array.isArray(stored.pendingContexts) ? stored.pendingContexts : [])
            .concat(reportState.pendingContexts)
            .filter((entry: ReportEntry) => entry && entry.context)
            .forEach((entry: ReportEntry) => merged.set(key(entry), entry));
          reportState.pendingContexts = Array.from(merged.values());
          reportState.tabSources = Object.assign({}, stored.tabSources || {}, reportState.tabSources);
          cleanupContexts(Date.now());
        }
        finish(true);
      });
    } catch (_error) {
      clearTimeout(timer);
      finish(false);
    }
  }

  function updateActionState(settings?: unknown) {
    if (typeof options.onEnabledChange === 'function') {
      options.onEnabledChange((settings as ReportSettings | undefined)?.enabled !== false);
      return;
    }
    if (!hasChromeApi(['action'])) {
      return;
    }

    const enabled = (settings as ReportSettings | undefined)?.enabled !== false;
    if (chrome.action.setBadgeText) {
      chrome.action.setBadgeText({
        text: enabled ? '' : REPORT_ACTION_STATE.OFF_BADGE_TEXT,
      });
    }
    if (chrome.action.setBadgeBackgroundColor) {
      chrome.action.setBadgeBackgroundColor({
        color: REPORT_ACTION_STATE.OFF_BADGE_COLOR,
      });
    }
    if (chrome.action.setTitle) {
      chrome.action.setTitle({
        title: actionTitle(!enabled),
      });
    }
  }

  function syncGet(keys: string[], callback: (items: Record<string, unknown> | undefined) => void) {
    try {
      chrome.storage.sync.get(keys, (items) => {
        consumeLastError();
        callback(items as Record<string, unknown> | undefined);
      });
    } catch (_error) {
      callback(undefined);
    }
  }

  function loadSettings() {
    if (!hasChromeApi(['storage', 'sync', 'get'])) {
      updateActionState(settingsCache);
      return;
    }
    // 3.10: 통합 설정과 활성 프리셋을 읽는다(core/config/runtime-settings).
    loadRuntimeConfig(syncGet, (config) => {
      settingsCache = reportSettingsFrom(config);
      settingsLoaded = true;
      updateActionState(settingsCache);
    });
  }

  function cleanupContexts(now: number) {
    // B10(PLAN.md 8절): 전체 30개 대신 탭마다 30개, 전체 200개.
    reportState.pendingContexts = capContexts(
      reportState.pendingContexts.filter((entry) => now - entry.context.capturedAt < CONTEXT_TTL_MS),
    );

    for (const [tabId, entry] of Object.entries(reportState.tabSources)) {
      if (!entry || now - entry.capturedAt >= CONTEXT_TTL_MS) {
        delete reportState.tabSources[tabId];
      }
    }

    for (const [downloadId, state] of Object.entries(reportState.zipDownloadStates)) {
      if (!state || now - state.createdAt >= DOWNLOAD_STATE_TTL_MS) {
        delete reportState.zipDownloadStates[downloadId];
      }
    }
  }

  function isRenamedByOtherExtension(item: DownloadItemLike | null | undefined): boolean {
    // byExtensionId/Name identify the initiator, not a filename-changing extension.
    if (item && item.byExtensionId && hasChromeApi(['runtime', 'id'])) return item.byExtensionId !== chrome.runtime.id;
    const name = String((item && item.byExtensionName) || '').trim();
    // 4.12: 크롬은 확장 이름을 브라우저 언어로 준다. 우리 이름(ko·en) 어느 쪽이든 우리 다운로드다.
    return Boolean(name) && !Object.values(APP_NAMES).some((own) => name.includes(own));
  }

  function isAcademicHostDownload(item: DownloadItemLike | null | undefined): boolean {
    // 2.1: 보고서 쪽이 손을 떼는 판단이라 느슨한 판정을 쓴다(PLAN.md S1).
    return downloadValues(item).some((value) => looksLikeAcademicSite(value));
  }

  function hasEminwonQueueContext() {
    return reportState.pendingContexts.some(
      (entry) => entry.context && entry.context.source === EMINWON_SOURCE && entry.context.queueBatchId,
    );
  }

  function ensureTabSource(tabId: number): TabSource {
    const key = String(tabId);
    if (!reportState.tabSources[key]) {
      reportState.tabSources[key] = {
        source: 'unknown',
        pageUrl: '',
        frames: {},
        capturedAt: Date.now(),
      };
    }
    if (!reportState.tabSources[key].frames) {
      reportState.tabSources[key].frames = {};
    }
    return reportState.tabSources[key];
  }

  function rememberTabSource(tabId: unknown, source: unknown, pageUrl: unknown, frameId: unknown) {
    if (!Number.isInteger(tabId) || (tabId as number) < 0 || !source) {
      return;
    }

    const entry = ensureTabSource(tabId as number);
    const isEminwon = source === EMINWON_SOURCE || String(pageUrl || '').includes(EMINWON_HOST);
    if (isEminwon || entry.source === 'unknown') {
      entry.source = isEminwon ? EMINWON_SOURCE : (source as string);
    }
    if (pageUrl) {
      entry.pageUrl = pageUrl as string;
    }
    entry.capturedAt = Date.now();

    if (Number.isInteger(frameId) && (frameId as number) >= 0) {
      entry.frames[String(frameId)] = {
        source: source as string,
        pageUrl: (pageUrl as string) || '',
        capturedAt: entry.capturedAt,
      };
    }
  }

  // 2.6(PLAN.md S4): 자식 프레임이 e-minwon 컨텍스트를 달라고 하면, 같은 탭의 e-minwon 프레임에 프레임을 지정해 묻고
  // 받은 컨텍스트를 돌려준다. 원래는 프레임끼리 postMessage로 주고받았는데, origin "null"을 믿고 대상이 "*"라
  // 페이지가 가짜 컨텍스트를 넣거나 순차 다운로드를 시킬 수 있었다.
  // 물어볼 프레임은 기록된 주소가 e-minwon 호스트인 프레임뿐이다. 기록된 주소는 관문이 발신 프레임과 같은 출처일 때만
  // 받아 준 값이므로(resolvePageUrl), 그 프레임이 실제로 e-minwon 출처라는 뜻이다.
  function isEminwonHostUrl(url: unknown): boolean {
    try {
      const parsed = new URL(url as string);
      return parsed.protocol === 'https:' && !parsed.port && hostMatchesDomain(parsed.hostname, EMINWON_HOST);
    } catch (_error) {
      return false;
    }
  }

  function eminwonResponderFrameIds(tabId: number, requesterFrameId: unknown): number[] {
    const source = tabSource(tabId);
    if (!source || !source.frames) {
      return [];
    }
    return Object.entries(source.frames)
      .filter(([frameId, frame]) => Number(frameId) !== requesterFrameId && frame && isEminwonHostUrl(frame.pageUrl))
      .map(([frameId]) => Number(frameId))
      .filter((frameId) => Number.isInteger(frameId) && frameId >= 0);
  }

  function sanitizeRelayedContexts(contexts: unknown): unknown[] {
    if (!Array.isArray(contexts)) {
      return [];
    }
    return contexts.filter(isSaneReportContext).slice(0, EMINWON_RELAY_MAX_CONTEXTS);
  }

  function relayEminwonContexts(
    tabId: number,
    requesterFrameId: unknown,
    sendResponse: (response?: unknown) => void,
  ): boolean {
    const targets = eminwonResponderFrameIds(tabId, requesterFrameId);
    if (targets.length === 0 || !hasChromeApi(['tabs', 'sendMessage'])) {
      sendResponse({ contexts: [] });
      return false;
    }
    let remaining = targets.length;
    let finished = false;
    targets.forEach((frameId) => {
      sendQueueMessage(tabId, frameId, { type: EMINWON_GET_CONTEXTS_TYPE }, (error, response) => {
        if (finished) {
          return;
        }
        const contexts = error
          ? []
          : sanitizeRelayedContexts(response && (response as { contexts?: unknown }).contexts);
        remaining -= 1;
        if (contexts.length > 0 || remaining === 0) {
          finished = true;
          sendResponse({ contexts });
        }
      });
    });
    return true;
  }

  function ensureReady(callback: () => void) {
    whenSettingsReady(() => restoreState(callback));
  }

  function whenSettingsReady(done: () => void) {
    if (settingsLoaded || !hasChromeApi(['storage', 'sync', 'get'])) {
      done();
      return;
    }
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        done();
      }
    };
    const timer = setTimeout(finish, 1500);
    loadRuntimeConfig(syncGet, (config) => {
      clearTimeout(timer);
      settingsCache = reportSettingsFrom(config);
      settingsLoaded = true;
      finish();
    });
  }

  // 이 확장이 이 다운로드에 붙이고 싶은 이름을 정한다. callback({ filename, conflictAction } | undefined)
  // coop.js가 다운로드마다 한 번만 부르고, 자기 리스너와 논문 확장의 문의가 결과를 함께 쓴다.
  // 크롬의 DownloadItem에는 탭 ID가 없다. 다운로드를 시작한 페이지(referrer)가 어느 탭의 어느
  // 프레임이었는지로 탭을 알아내 e-minwon 큐·같은 탭 판정이 실제로 동작하게 한다.
  function resolveDownloadTabId(item: DownloadItemLike | null | undefined): number {
    if (!item) return -1;
    if (Number.isInteger(item.tabId) && (item.tabId as number) >= 0) return item.tabId as number;
    const referrer = item.referrer || '';
    if (!referrer) return -1;
    const same = sameUrl;
    let best = null;
    for (const [tabId, source] of Object.entries(reportState.tabSources)) {
      if (!source) continue;
      const urls = [source.pageUrl].concat(Object.values(source.frames || {}).map((frame) => frame && frame.pageUrl));
      if (urls.some((url) => url && same(url, referrer)) && (!best || source.capturedAt > best.at)) {
        best = { tabId: Number(tabId), at: source.capturedAt || 0 };
      }
    }
    if (!best) {
      for (const entry of reportState.pendingContexts) {
        if (
          entry &&
          entry.context &&
          Number.isInteger(entry.tabId) &&
          entry.tabId >= 0 &&
          same(entry.context.pageUrl, referrer) &&
          (!best || entry.context.capturedAt > best.at)
        ) {
          best = { tabId: entry.tabId, at: entry.context.capturedAt || 0 };
        }
      }
    }
    return best ? best.tabId : -1;
  }

  function withResolvedTab<T extends DownloadItemLike | null | undefined>(item: T): T {
    if (!item || (Number.isInteger(item.tabId) && (item.tabId as number) >= 0)) return item;
    const tabId = resolveDownloadTabId(item);
    return tabId >= 0 ? (Object.assign({}, item, { tabId }) as T) : item;
  }

  function decideReportFilename(rawDownloadItem: DownloadItemLike, callback: (suggestion?: unknown) => void) {
    const downloadItem = rawDownloadItem;
    let finished = false;
    const done = (suggestion?: unknown) => {
      if (finished) return;
      finished = true;
      callback(suggestion);
    };
    // 학술 DB 다운로드는 논문 확장의 몫이다. 상태를 읽을 필요도 없이 바로 답한다.
    if (isAcademicHostDownload(downloadItem)) {
      done();
      return;
    }
    if ((settingsLoaded || !hasChromeApi(['storage', 'sync', 'get'])) && (stateRestored || !stateArea())) {
      stateRestored = true;
      decideDownloadFilename(downloadItem, done);
      return;
    }
    // 워커가 막 깨어났다: 설정과 저장된 보고서 정보를 읽은 뒤 판단한다.
    const watchdog = setTimeout(() => done(), 3300);
    whenSettingsReady(() => {
      // 2.15(PLAN.md S15): 꺼져 있으면 설정 한 번만 읽고 답한다. 저장된 보고서 정보(session)를 기다리지 않는다.
      if (!settingsCache.enabled) {
        clearTimeout(watchdog);
        done();
        return;
      }
      restoreState(() => {
        clearTimeout(watchdog);
        if (!finished) decideDownloadFilename(downloadItem, done);
      });
    });
  }

  function decideDownloadFilename(raw: DownloadItemLike, safeSuggest: (suggestion?: unknown) => void) {
    const downloadItem = withResolvedTab(raw);
    try {
      if (!settingsCache.enabled) {
        safeSuggest();
        return;
      }

      if (maybeCancelEminwonZip(downloadItem)) {
        safeSuggest();
        return;
      }

      // 2.9(PLAN.md S7): 문서일 때만 개입한다. 형식을 모르면 등록 보고서 사이트의 다운로드일 때만.
      if (!typeAllowsRename(downloadItem, () => downloadValues(downloadItem).some((value) => isReportSite(value)))) {
        safeSuggest();
        return;
      }

      // 학술 DB 다운로드는 decideReportFilename에서 먼저 제외한다.
      // 다른 확장이 직접 시작한 다운로드는 큐 진행 중이 아닌 한 양보한다.
      if (!hasEminwonQueueContext() && isRenamedByOtherExtension(downloadItem)) {
        safeSuggest();
        return;
      }

      const entry = chooseContextEntry(downloadItem);
      if (!entry || !entry.context || options.siteDisabled?.(entry.context.pageUrl)) {
        safeSuggest();
        return;
      }

      const context = entry.context;
      const filename = renderReportFilename(context, settingsCache, downloadItem, {
        maxBytes: filenameByteLimit,
      });
      if (!filename) {
        debugWarn('leaving download filename unchanged because rendered filename is empty', {
          downloadId: downloadItem && downloadItem.id,
          context,
        });
        safeSuggest();
        return;
      }

      reportLocations.set(raw, {
        excavation: context.source === EMINWON_SOURCE || excavationTitle(context.reportTitle, context.fileTitle),
        province: context.province,
        district: context.district,
      });
      safeSuggest({
        filename,
        conflictAction: 'uniquify',
      });
      persistState();
      notifyEminwonQueueDownloadStarted(entry, downloadItem, filename);
    } catch (error) {
      debugWarn('leaving download filename unchanged after filename handler error', {
        downloadId: downloadItem && downloadItem.id,
        message: error && (error as { message?: string }).message,
      });
      safeSuggest();
    }
  }

  // B7(PLAN.md 8절): 팝업 인용문용 보고서 정보는 storage.session에 둔다. 원래는 local에 두어 브라우저를 다시 켠 뒤
  // 같은 탭 번호를 받은 다른 탭에서 예전 보고서의 인용문이 보일 수 있었다. 팝업은 읽을 때 저장된 주소와 탭 주소도 비교한다.
  const REPORT_METADATA_KEY_PREFIX = 'reportMetadata_';

  function reportMetadataArea() {
    return hasChromeApi(['storage', 'session', 'get']) ? chrome.storage.session : null;
  }

  const metadataQueues = new Map<number, Array<(done: () => void) => void>>();
  const metadataRevisions = new Map<number, number>();

  function queueMetadata(tabId: number, action: (done: () => void) => void) {
    const queue = metadataQueues.get(tabId) ?? [];
    queue.push(action);
    metadataQueues.set(tabId, queue);
    if (queue.length !== 1) return;
    const next = () => {
      const current = queue[0];
      if (!current) {
        metadataQueues.delete(tabId);
        return;
      }
      let finished = false;
      current(() => {
        if (finished) return;
        finished = true;
        queue.shift();
        next();
      });
    };
    next();
  }

  function forgetReportMetadata(tabId: number) {
    metadataRevisions.set(tabId, (metadataRevisions.get(tabId) ?? 0) + 1);
    const area = reportMetadataArea();
    if (!area) return;
    queueMetadata(tabId, (done) => {
      try {
        area.remove([`${REPORT_METADATA_KEY_PREFIX}${tabId}`], () => {
          consumeLastError();
          done();
        });
      } catch {
        done();
      }
    });
  }

  // 예전 버전이 local에 남긴 사본을 지운다.
  function removeLegacyReportMetadata() {
    if (!hasChromeApi(['storage', 'local', 'get'])) return;
    chrome.storage.local.get(null, (items) => {
      consumeLastError();
      const keys = Object.keys(items || {}).filter((key) => key.startsWith(REPORT_METADATA_KEY_PREFIX));
      if (keys.length) chrome.storage.local.remove(keys, () => consumeLastError());
    });
  }

  function registerListeners() {
    if (!hasChromeApi(['runtime'])) {
      return;
    }

    // onMessage와 onDeterminingFilename은 엔트리포인트가 한 곳에서 등록한다(src/entrypoints/background.ts).
    chrome.runtime.onInstalled.addListener(() => {
      loadSettings();
      removeLegacyReportMetadata();
    });
    chrome.runtime.onStartup.addListener(loadSettings);
    loadSettings();
    restoreState();

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync' || !Object.keys(changes || {}).some(isRuntimeSettingsKey)) {
        return;
      }
      loadSettings();
    });

    // onMessageExternal(공존 프로토콜)은 두 확장을 합치면서 없앴다.

    // 2.17(B13): chrome.action.onClicked(설정 페이지 열기)는 지웠다. 툴바에 팝업이 있어 이 이벤트는 오지 않는다.

    // B5(PLAN.md 8절): onCreated·onChanged의 DownloadItem에는 탭 ID가 없다. 원래는 그대로 넘겨 순차 다운로드 요청이
    // 탭 없이 나가 실패했다. 설정과 저장된 탭 출처를 읽은 뒤 referrer로 탭을 찾아 넘긴다.
    chrome.downloads.onCreated.addListener((downloadItem) => {
      ensureReady(() => maybeCancelEminwonZip(withResolvedTab(downloadItem)));
    });

    chrome.downloads.onChanged.addListener((delta) => {
      if (!delta || !Number.isInteger(delta.id)) {
        return;
      }
      if (!delta.filename && !delta.mime && !delta.url && !delta.state) {
        return;
      }

      // A changed filename can be Chrome uniquifying or the user editing Save As.
      // It does not identify interference by another extension.
      chrome.downloads.search({ id: delta.id }, (items) => {
        if (chrome.runtime.lastError || !items || !items[0]) {
          return;
        }
        // ZIP 정리는 순차 다운로드 시작이 확인된 뒤 취소 처리에서만 예약한다.
        ensureReady(() => maybeCancelEminwonZip(withResolvedTab(items[0])));
      });
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      forgetReportMetadata(tabId);
      if (!stateRestored) {
        forgottenTabsDuringRestore.add(String(tabId));
      }
      delete reportState.tabSources[String(tabId)];
      persistState();
    });

    // 다운로드 링크를 누르는 순간에도 탭은 "loading"이 된다. 그때 지우면 방금 담은 정보가
    // 사라질 수 있으므로, 실제로 다른 주소로 옮겨 갔을 때만 팝업용 페이지 정보를 비운다.
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      // 2.10b(PLAN.md S8.4 5번): tabs 권한이 없으면 등록·허용 사이트가 아닌 페이지의 주소는 오지 않는다.
      // 그런 페이지가 다 뜨면(status complete인데 주소가 없다) 보고서 사이트를 떠난 것으로 본다. 보고서 사이트는 모두
      // 등록 사이트라 주소가 보인다. 링크를 누르는 순간의 loading으로는 판단하지 않는다.
      if (changeInfo && !changeInfo.url && changeInfo.status === 'complete' && tab && !tab.url) {
        forgetReportMetadata(tabId);
        // 이 이벤트로 워커가 막 깨어났으면 복원이 끝난 뒤에 지운다(onRemoved와 같다).
        if (!stateRestored) {
          forgottenTabsDuringRestore.add(String(tabId));
          persistState();
        } else if (reportState.tabSources[String(tabId)]) {
          delete reportState.tabSources[String(tabId)];
          persistState();
        }
        return;
      }
      if (changeInfo && changeInfo.url) {
        forgetReportMetadata(tabId);
        const source = reportState.tabSources[String(tabId)];
        if (source && source.pageUrl && !sameUrl(source.pageUrl, changeInfo.url) && !isReportSite(changeInfo.url)) {
          delete reportState.tabSources[String(tabId)];
          persistState();
        }
      }
    });
  }

  function onMessage(
    message: Record<string, unknown> | null | undefined,
    sender: ChromeMessageSender | null | undefined,
    sendResponse: (response?: unknown) => void,
  ) {
    if (!message) {
      return;
    }

    // 1.13: 공존 프로토콜(coop.js)을 없애면서 COOP_STATUS 응답도 없앴다.

    if (message.type === REPORT_METADATA_EXTRACTED_TYPE && sender && sender.tab) {
      const tabId = sender.tab.id;
      const metadata = message.metadata as { url?: string; isTableExtract?: boolean } | undefined;
      if (!metadata || typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) {
        return;
      }
      const source = metadata.url && metadata.url.includes(EMINWON_HOST) ? EMINWON_SOURCE : REPORT_SOURCES.UNKNOWN;
      rememberTabSource(tabId, source, metadata.url, sender.frameId);
      const area = reportMetadataArea();
      if (!area) return;
      const key = `${REPORT_METADATA_KEY_PREFIX}${tabId}`;
      const revision = metadataRevisions.get(tabId) ?? 0;
      queueMetadata(tabId, (done) => {
        if ((metadataRevisions.get(tabId) ?? 0) !== revision) return done();
        try {
          area.get(key, (result) => {
            // 이전 표 정보의 우선순위를 확인하지 못했거나 탭이 이동했다면 덮어쓰지 않는다.
            if (consumeLastError() || (metadataRevisions.get(tabId) ?? 0) !== revision) return done();
            const existing = (result && result[key]) as { url?: string; isTableExtract?: boolean } | undefined;
            const samePage = existing && sameUrl(existing.url, metadata.url);
            if (existing && samePage && !metadata.isTableExtract && existing.isTableExtract) return done();
            try {
              area.set({ [key]: metadata }, () => {
                consumeLastError();
                done();
              });
            } catch {
              done();
            }
          });
        } catch {
          done();
        }
      });
      return;
    }

    if (message.type === EMINWON_CONTEXT_REQUEST_TYPE && sender && sender.tab) {
      return relayEminwonContexts(sender.tab.id as number, sender.frameId, sendResponse);
    }

    if (message.type === PAGE_READY_TYPE && sender && sender.tab) {
      rememberTabSource(sender.tab.id, message.source, message.pageUrl, sender.frameId);
      persistState();
      return;
    }

    if (message.type === MESSAGE_TYPE && message.context) {
      const context = withDerivedContext(message.context as Record<string, unknown>) as unknown as ReportContext;
      context.capturedAt = context.capturedAt || Date.now();

      const tabId = sender && sender.tab ? sender.tab.id : -1;
      const frameId = sender ? sender.frameId : 0;
      rememberTabSource(tabId, context.source, context.pageUrl, frameId);

      const existingIndex = reportState.pendingContexts.findIndex((entry) => {
        if (!entry || entry.tabId !== tabId || !entry.context) {
          return false;
        }
        if (context.queueBatchId || entry.context.queueBatchId) {
          return Boolean(
            context.queueBatchId &&
            entry.context.queueBatchId === context.queueBatchId &&
            String(entry.context.queueOrder || '') === String(context.queueOrder || ''),
          );
        }
        if (context.downloadUrl && entry.context.downloadUrl === context.downloadUrl) {
          return true;
        }
        if (context.originalFilename && entry.context.originalFilename === context.originalFilename) {
          return true;
        }
        return Boolean(
          !context.downloadUrl &&
          !context.originalFilename &&
          !entry.context.downloadUrl &&
          !entry.context.originalFilename &&
          entry.frameId === frameId &&
          entry.context.pageUrl === context.pageUrl &&
          entry.context.reportTitle === context.reportTitle &&
          String(entry.context.sequenceNumber || '') === String(context.sequenceNumber || ''),
        );
      });

      if (existingIndex >= 0) {
        (reportState.pendingContexts[existingIndex] as ReportEntry).context = context;
        (reportState.pendingContexts[existingIndex] as ReportEntry).frameId = frameId;
      } else {
        reportState.pendingContexts.push({
          context,
          tabId: tabId as number,
          frameId,
        });
      }
      cleanupContexts(Date.now());
      persistState();
    }
  }

  return {
    _state: {
      get pendingContexts() {
        return reportState.pendingContexts;
      },
      get tabSources() {
        return reportState.tabSources;
      },
      get zipDownloadStates() {
        return reportState.zipDownloadStates;
      },
      reset() {
        stateRestored = true;
        stateRestoreWaiters = [];
        needsPersistAfterRestore = false;
        forgottenTabsDuringRestore = new Set();
        settingsLoaded = false;
        reportState.pendingContexts = [];
        reportState.tabSources = {};
        reportState.zipDownloadStates = {};
        settingsCache = defaultReportSettings();
      },
      setSettings(settings: unknown) {
        settingsCache = withReportSettings(settings);
      },
    },
    decideReportFilename,
    resolveDownloadTabId,
    cleanupContexts,
    chooseContextEntry,
    eminwonFrameIds,
    hasEminwonQueueContext,
    hasEminwonTabEvidence,
    isAcademicHostDownload,
    isLikelyEminwonDownload,
    isRenamedByOtherExtension,
    isZipDownload,
    maybeCancelEminwonZip,
    notifyEminwonQueueDownloadStarted,
    rememberTabSource,
    requestEminwonQueue,
    sendQueueMessage,
    updateActionState,
    zipState,
    registerListeners,
    onMessage,
    relayEminwonContexts,
    decide: decideReportFilename,
  };
}
