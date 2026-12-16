// 논문 쪽 서비스 워커 런타임: 설정·진단·Crossref 보강·리스너 등록·파일명 결정 흐름·메시지 처리 (PLAN.md 8.1).
// 원본: legacy-paper/src/background.js → src/legacy/paper/background-core.ts(1단계) → 여기(2.18, 타입을 붙여 옮김).
// 짝짓기·저장·탭 계보는 core/match의 모듈에 있다. chrome.* 콜백 호출과 hasChromeApi 검사는 6.9대로 그대로 둔다
// (크롬에서 WXT의 browser는 chrome과 같다). 서지 함수는 core/extract·core/match에서 이름으로 가져온다(4.14).
import { excavationTitle } from '../model/report-category';
import { reportLocations } from './report-location';
import { collectionViewerId, matchesCollectionViewer } from '../download/viewer-pdf';
import { findRissListViewer } from '../download/riss-viewer';
import { typeAllowsRename } from '../download/document-type';
import { capContexts } from '../match/context-cap';
import { isRuntimeSettingsKey, loadRuntimeConfig, type RuntimeConfig } from '../config/runtime-settings';
import {
  applyUserEdits,
  fieldSources,
  isPaperKey,
  paperKeyOf,
  parseUserEdits,
  parseUserEditsMap,
  putUserEdits,
  USER_EDITS_STORAGE_KEY,
  type UserEdits,
  type UserEditsMap,
} from '../match/user-edits';
import {
  applyLlmEstimates,
  LLM_ESTIMATES_STORAGE_KEY,
  parseLlmEstimates,
  parseLlmEstimatesMap,
  putLlmEstimate,
  type LlmEstimatesMap,
  isEstimateProvider,
} from '../match/llm-estimates';
import { downloadValues, isDocumentDownload, isLikelyViewerDownload } from '../match/paper-match';
import * as contextStore from '../match/context-store';
import { createPaperMatcher } from '../match/paper-matcher';
import * as tabGraph from '../match/tab-graph';
import { validTabId } from '../match/tab-graph';
import { PAPER_MESSAGES } from '../messaging/messages';
import { handleUserAdapterMessage } from './user-adapter-background';
import { PAPER_SOURCES } from '../config/sources';
import { CONTEXT_SETTLE_DELAY_MS, CONTEXT_TTL_MS, CROSSREF_FETCH_TIMEOUT_MS } from '../config/timing';
import { MAX_DOWNLOAD_DIAGNOSTICS, MAX_FILENAME_BYTES } from '../config/limits';
import { ACTION_STATE } from '../config/app';
import { KNOWN_HOST_PATTERNS } from '../match/paper-matcher';
import { isAcademicSite, looksLikeReportSite, sameUrl } from '../sites/site-policy';
import { actionTitle } from '../config/app';
import { renderPaperFilename } from '../format/filename';
import { paperFilenameFromUrl } from '../format/file-name-parts';
import { defaultRuntimeConfig } from '../config/runtime-settings';
import type { Template } from '../format/template';
import { parseCrossrefWork } from '../extract/standard/crossref';
import { fetchCrossrefWork } from '../net/crossref-fetch';
import { isUsableTitle } from '../extract/text';
import { extractDcollectionId } from '../match/paper-match';
import type { ContextEntry, StoredContext, StoredMetadata } from '../match/context-store';
import type { DownloadLike } from '../match/paper-match';
import type { FocusInfo } from '../match/paper-matcher';

import type { ChromeApi, ChromeTab } from '../browser/chrome-api';

// 2.1: 논문 쪽이 손을 떼는 판단이라 느슨한 판정을 쓴다(PLAN.md S1). 옛 constants.isBlacklistedSite(4.14).
const isBlacklistedSite = looksLikeReportSite;

/** 다운로드 진단 기록(개발용, 기본 꺼짐)의 저장 키 */
export const DOWNLOAD_DIAGNOSTICS_STORAGE_KEY = 'paperRenameDownloadDiagnostics';
export const DIAGNOSTICS_ENABLED_STORAGE_KEY = 'paperRenameDiagnosticsEnabled';

// 전역 chrome(테스트에서는 가짜 객체)을 부를 때 읽는다. 타입만 붙인다(2.18).
declare const chrome: ChromeApi;

/**
 * @param options.onEnabledChange 주어지면 updateActionState가 툴바를 직접 바꾸지 않고 켜짐 여부만 알린다.
 *   통합 확장에서는 두 쪽의 상태를 합쳐 엔트리포인트가 툴바를 정한다(원본 테스트는 옵션 없이 원래 동작을 쓴다).
 */
/** 논문 쪽이 쓰는 설정(통합 설정과 활성 프리셋에서 만든다, 3.10·3.12) */
interface PaperSettings {
  enabled: boolean;
  useCrossref: boolean;
  maxFilenameLength: number;
  downloadFolder: string;
  preset: Template;
  /** D14: 보고서로 표시된 자료(헤리포 보고서 등)에 쓰는 보고서 쪽 활성 프리셋 */
  reportPreset: Template;
}

function paperSettingsFrom(config: RuntimeConfig): PaperSettings {
  return {
    enabled: config.settings.enabled.paper,
    useCrossref: config.settings.useCrossref,
    maxFilenameLength: config.settings.maxFilenameLength,
    downloadFolder: config.settings.downloadFolder,
    preset: config.presets.paper,
    reportPreset: config.presets.report,
  };
}

const defaultPaperSettings = (): PaperSettings => paperSettingsFrom(defaultRuntimeConfig());

/** 테스트가 넘기는 일부 값(예: { useCrossref: true })을 기본값 위에 얹는다 */
function withPaperSettings(partial: Partial<PaperSettings>): PaperSettings {
  const next = defaultPaperSettings();
  if (typeof partial.enabled === 'boolean') next.enabled = partial.enabled;
  if (typeof partial.useCrossref === 'boolean') next.useCrossref = partial.useCrossref;
  return next;
}

interface SenderLike {
  id?: string;
  url?: string;
  frameId?: number;
  tab?: { id?: number };
}
interface Diagnostic {
  [key: string]: unknown;
}
interface DiagnosticInput {
  status: string;
  reason?: string;
  downloadItem?: DownloadLike | null;
  entry?: ContextEntry | null;
  match?: { score?: number; [key: string]: unknown } | null;
  suggestedFilename?: string;
  [key: string]: unknown;
}
interface CreatePaperBackgroundOptions {
  siteDisabled?: (url: unknown) => boolean;
  onEnabledChange?: (enabled: boolean) => void;
}

export function createPaperBackground(options: CreatePaperBackgroundOptions = {}) {
  let settingsCache = defaultPaperSettings();
  // 수집한 논문 정보, 팝업용 페이지 정보, 탭 계보(원문보기/뷰어가 새 탭·팝업으로 열려도 "어느 논문 페이지에서 열었는지")와
  // 탭 최상위 주소, 저장·복원 상태. 상태는 이 인스턴스가 갖는다(core/match/context-store, tab-graph).
  const store = contextStore.createContextStore(CONTEXT_TTL_MS);
  const graph = store.graph;
  // 다운로드와 논문 정보를 짝짓는 판정(core/match/paper-matcher). hasContextMetadata는 아래의 함수 선언이다.
  const matcher = createPaperMatcher(store, {
    hasContextMetadata,
    knownHostPatterns: KNOWN_HOST_PATTERNS,
    extractDcollectionId: (urlText) => extractDcollectionId(urlText),
    filenameFromUrl: (value) => paperFilenameFromUrl(value),
  });
  const {
    hasExplicitContextMatch,
    isTrustedPaperContext,
    resolveDownloadTabId,
    withResolvedTab,
    withFocusedTab,
    mayNeedFocusedTab,
    hasRelatedTrustedContext,
    extractPaperId,
    contextScore,
    contextAge,
    selectContextMatch,
    selectContextEntry,
  } = matcher;
  let recentDiagnostics: Diagnostic[] = [];
  let diagnosticsEnabled = false;
  // onDeterminingFilename 안에서 fetch가 다운로드를 붙잡고 있지 않도록 상한을 둔다.
  // 포커스/활성 탭 조회가 응답하지 않아도 다운로드가 멈추지 않도록 하는 상한.
  const FOCUS_INFO_TIMEOUT_MS = 700;
  // 파일명 한 조각의 UTF-8 바이트 상한을 OS에 맞춰 정한다.
  // Windows(NTFS)는 255 UTF-16 단위라 사용자의 문자 수 설정이 먼저 걸리므로 상한이 필요 없고,
  // macOS(APFS)/리눅스(ext4 등)는 255바이트라 한글 제목이 쉽게 넘쳐 별도 상한이 필요하다.
  // navigator는 서비스 워커에서 동기로 읽히므로 getPlatformInfo의 비동기 경합이 없다.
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

  // B11(3.10): 팝업에서 고친 서지. 논문 열쇠별로 session에 둔다(core/match/user-edits). null이면 아직 안 읽었다.
  let userEdits: UserEditsMap | null = null;
  // 5.4: AI 추정 서지(core/match/llm-estimates). 고친 값과 같은 읽기에서 함께 읽는다(새 대기를 만들지 않는다).
  let llmEstimates: LlmEstimatesMap | null = null;
  const userEditsWaiters: Array<(ok: boolean) => void> = [];
  const writeQueue: Array<(done: () => void) => void> = [];
  const committedReadWaiters: Array<(ok: boolean) => void> = [];

  // 각 기록은 전체 맵을 쓰므로 저장이 끝난 다음 요청이 최신 맵에서 시작해야 한다.
  function queueWrite(write: (done: () => void) => void) {
    writeQueue.push(write);
    if (writeQueue.length !== 1) return;
    const next = () => {
      const current = writeQueue[0];
      if (!current) {
        committedReadWaiters.splice(0).forEach(loadCommittedEdits);
        return;
      }
      current(() => {
        writeQueue.shift();
        next();
      });
    };
    next();
  }

  function loadUserEdits(callback: (ok: boolean) => void) {
    if (userEdits) {
      callback(true);
      return;
    }
    userEditsWaiters.push(callback);
    if (userEditsWaiters.length > 1) return;
    const finish = (value: unknown, estimates?: unknown) => {
      userEdits = parseUserEditsMap(value);
      llmEstimates = parseLlmEstimatesMap(estimates);
      userEditsWaiters.splice(0).forEach((fn) => fn(true));
    };
    const fail = () => userEditsWaiters.splice(0).forEach((fn) => fn(false));
    const area = contextArea();
    if (!area || typeof area.get !== 'function') {
      finish(undefined);
      return;
    }
    try {
      area.get([USER_EDITS_STORAGE_KEY, LLM_ESTIMATES_STORAGE_KEY], (result) => {
        if (consumeLastError()) {
          fail();
          return;
        }
        const items = (result || {}) as Record<string, unknown>;
        finish(items[USER_EDITS_STORAGE_KEY], items[LLM_ESTIMATES_STORAGE_KEY]);
      });
    } catch (_error) {
      fail();
    }
  }

  function loadCommittedEdits(callback: (ok: boolean) => void) {
    if (writeQueue.length) {
      committedReadWaiters.push(callback);
      return;
    }
    loadUserEdits(callback);
  }

  function editsFor(context: StoredContext | null | undefined): UserEdits | undefined {
    const key = paperKeyOf(context as Parameters<typeof paperKeyOf>[0], extractPaperId);
    return key && userEdits ? userEdits[key]?.fields : undefined;
  }

  function estimateFor(context: StoredContext | null | undefined) {
    const key = paperKeyOf(context as Parameters<typeof paperKeyOf>[0], extractPaperId);
    return key && llmEstimates ? llmEstimates[key] : undefined;
  }

  /** 얹는 순서(5.4): 페이지(Crossref가 채운 칸 포함) → AI 추정(빈 칸만) → 고친 값 */
  function layeredMetadata(context: StoredContext) {
    const original = (context.metadata || {}) as StoredMetadata;
    const estimate = estimateFor(context);
    const estimated = applyLlmEstimates(original, estimate?.fields);
    const edits = editsFor(context);
    return {
      original,
      estimated: estimated.metadata,
      filled: estimated.filled,
      estimateProvider: estimate?.provider,
      edits,
      metadata: applyUserEdits(estimated.metadata, edits),
    };
  }

  /**
   * AI 추정을 논문 열쇠로 저장한다(5.4). 값은 고친 값과 같은 스키마로 다시 본다. 부르는 쪽: 팝업(SET_LLM_ESTIMATE),
   * 자동 실행(엔트리포인트가 LLM 쪽에 넘긴다). 이 파일은 core/llm을 모른다.
   */
  function saveLlmEstimate(
    key: string,
    fields: unknown,
    callback: (ok: boolean) => void = () => undefined,
    provider?: unknown,
  ) {
    const estimate = isPaperKey(key) ? parseLlmEstimates(fields) : null;
    if (!estimate) {
      callback(false);
      return;
    }
    queueWrite((done) =>
      loadUserEdits((loaded) => {
        if (!loaded) {
          try {
            callback(false);
          } finally {
            done();
          }
          return;
        }
        // loadUserEdits가 성공하면 수정값과 AI 추정 맵을 함께 초기화한다.
        const next = putLlmEstimate(
          llmEstimates!,
          key,
          estimate,
          Date.now(),
          isEstimateProvider(provider) ? provider : undefined,
        );
        const area = contextArea();
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (ok) llmEstimates = next;
          try {
            callback(ok);
          } finally {
            done();
          }
        };
        if (!area) return finish(true);
        try {
          area.set({ [LLM_ESTIMATES_STORAGE_KEY]: next }, () => finish(!consumeLastError()));
        } catch {
          finish(false);
        }
      }),
    );
  }

  /** 팝업이 보낸 대상의 논문 열쇠(고친 값과 같은 규칙) */
  function estimateKeyOf(value: unknown): string {
    const target = (value || {}) as { paperKey?: unknown; pageUrl?: unknown; doi?: unknown; title?: unknown };
    return isPaperKey(target.paperKey)
      ? target.paperKey
      : paperKeyOf({ pageUrl: target.pageUrl, metadata: { doi: target.doi, titleMain: target.title } }, extractPaperId);
  }

  function hasLlmEstimate(key: string, callback: (has: boolean) => void) {
    loadCommittedEdits((loaded) => callback(!loaded || Boolean(llmEstimates && llmEstimates[key])));
  }

  // 팝업은 탭 정보에서 받은 열쇠(paperKey)를 그대로 돌려준다. 백그라운드에 정보가 없던 페이지(콘텐츠 스크립트에 직접
  // 물은 경우)는 주소·DOI·원래 제목으로 같은 규칙의 열쇠를 만든다.
  function saveUserEdits(
    target: { paperKey?: unknown; pageUrl?: unknown; doi?: unknown; title?: unknown },
    edits: UserEdits,
    callback: (result: { success: boolean; paperKey?: string }) => void,
  ) {
    const key = isPaperKey(target.paperKey)
      ? target.paperKey
      : paperKeyOf({ pageUrl: target.pageUrl, metadata: { doi: target.doi, titleMain: target.title } }, extractPaperId);
    if (!key) {
      callback({ success: false });
      return;
    }
    queueWrite((done) =>
      loadUserEdits((loaded) => {
        if (!loaded) {
          try {
            callback({ success: false, paperKey: key });
          } finally {
            done();
          }
          return;
        }
        // loaded가 참이면 loadUserEdits가 수정값 맵을 초기화한 상태다.
        const next = putUserEdits(userEdits!, key, edits, Date.now());
        const area = contextArea();
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (ok) userEdits = next;
          try {
            callback({ success: ok, paperKey: key });
          } finally {
            done();
          }
        };
        if (!area) return finish(true);
        try {
          area.set({ [USER_EDITS_STORAGE_KEY]: next }, () => finish(!consumeLastError()));
        } catch {
          finish(false);
        }
      }),
    );
  }

  function renderDownloadFilename(entry: ContextEntry, downloadItem: DownloadLike, event: DownloadLike) {
    const contextMetadata = layeredMetadata(entry.context).metadata;
    const metadata = Object.assign({}, contextMetadata, {
      originalFilename: contextMetadata.originalFilename || entry.context.originalFilename,
    });
    // A paper adapter can also supply technical reports. Keep the original event identity across tab resolution.
    if (metadata.documentType === 'report' && !reportLocations.has(event))
      reportLocations.set(event, { excavation: excavationTitle(metadata.titleMain, metadata.titleSub) });
    return renderPaperFilename(metadata, settingsCache, downloadItem, {
      maxBytes: filenameByteLimit,
    });
  }

  function hasChromeApi(path: string[]): boolean {
    let current: unknown = typeof chrome !== 'undefined' ? chrome : null;
    for (const key of path) {
      current = current && (current as Record<string, unknown>)[key];
    }
    return Boolean(current);
  }

  function consumeLastError() {
    return typeof chrome !== 'undefined' && chrome.runtime ? chrome.runtime.lastError : null;
  }

  function updateActionState(settings?: unknown) {
    if (typeof options.onEnabledChange === 'function') {
      options.onEnabledChange((settings as PaperSettings | undefined)?.enabled !== false);
      return;
    }
    if (!hasChromeApi(['action'])) {
      return;
    }
    const enabled = (settings as PaperSettings | undefined)?.enabled !== false;
    if (chrome.action.setBadgeText) {
      chrome.action.setBadgeText({ text: enabled ? '' : ACTION_STATE.OFF_BADGE_TEXT });
    }
    if (chrome.action.setBadgeBackgroundColor) {
      chrome.action.setBadgeBackgroundColor({ color: ACTION_STATE.OFF_BADGE_COLOR });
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

  function loadSettings(callback?: (settings: PaperSettings) => void) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (!hasChromeApi(['storage', 'sync', 'get'])) {
      // 저장소를 쓸 수 없으면 지금 값 그대로.
      updateActionState(settingsCache);
      done(settingsCache);
      return;
    }
    // 3.10: 통합 설정과 활성 프리셋을 읽는다(core/config/runtime-settings).
    loadRuntimeConfig(syncGet, (config) => {
      settingsCache = paperSettingsFrom(config);
      updateActionState(settingsCache);
      done(settingsCache);
    });
  }

  function cleanupContexts(now: unknown) {
    contextStore.cleanupContexts(store, now);
  }

  function hasContextMetadata(context: StoredContext | null | undefined): boolean {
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
      (metadata.source || context.source) === PAPER_SOURCES.DCOLLECTION &&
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

    // 앞에서 서지 식별 정보가 있는지 확인했고 저자 오염 검사도 통과했다.
    return true;
  }

  // 서비스 워커는 30초만 쉬어도 내려가며 메모리를 잃는다. 수집한 논문 정보는
  // storage.session(브라우저를 닫으면 사라짐, 디스크에 남지 않음)에만 둔다. MV3에는 session이 항상 있으므로
  // 디스크(local)로 폴백하지 않는다(2.12, PLAN.md S11). session이 없으면 메모리에만 둔다.
  function contextArea() {
    return contextStore.contextArea();
  }

  // 2.12(PLAN.md S11): 논문 정보와 관계없는 탭 기록을 정리한다(규칙은 core/match/tab-graph·context-store).
  function pruneTabGraph(now: unknown) {
    contextStore.pruneStoreGraph(store, now);
  }

  function persistContexts() {
    contextStore.persistContexts(store);
  }

  // 2.12(PLAN.md S11): 탭이 열리거나 주소가 바뀔 때마다 전체 상태를 다시 쓰지 않는다. 탭 계보만 바뀐 것은
  // 잠깐 모았다가 한 번 쓴다. 논문 정보·팝업 정보·탭 닫힘은 바로 쓰고, 그때 탭 계보도 함께 쓰이므로 대기 중인 쓰기는 취소한다.
  // 저장은 persistContexts를 거쳐 워커 기동 직후의 복원 보호를 그대로 받는다.
  function persistTabGraphSoon() {
    contextStore.persistTabGraphSoon(store);
  }

  function persistDiagnostics() {
    if (!hasChromeApi(['storage', 'local', 'set'])) {
      return;
    }
    chrome.storage.local.set(
      {
        [DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]: recentDiagnostics,
      },
      () => {
        consumeLastError();
      },
    );
  }

  function loadDiagnosticsEnabled() {
    if (!hasChromeApi(['storage', 'local', 'get'])) return;
    chrome.storage.local.get(DIAGNOSTICS_ENABLED_STORAGE_KEY, (result) => {
      diagnosticsEnabled = Boolean(result && result[DIAGNOSTICS_ENABLED_STORAGE_KEY]);
    });
  }

  function setDiagnosticsEnabled(enabled: unknown, callback: (enabled: boolean) => void) {
    diagnosticsEnabled = Boolean(enabled);
    if (!diagnosticsEnabled) {
      recentDiagnostics = [];
    }
    if (!hasChromeApi(['storage', 'local', 'set'])) {
      callback(diagnosticsEnabled);
      return;
    }
    chrome.storage.local.set(
      {
        [DIAGNOSTICS_ENABLED_STORAGE_KEY]: diagnosticsEnabled,
        [DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]: recentDiagnostics,
      },
      () => {
        consumeLastError();
        callback(diagnosticsEnabled);
      },
    );
  }

  function applyTabRemovalToState(tabId: number) {
    contextStore.applyTabRemovalToState(store, tabId);
  }

  function restoreContexts(callback?: () => void) {
    contextStore.restoreContexts(store, callback);
  }

  function loadDiagnostics(callback?: (diagnostics: Diagnostic[]) => void) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (!diagnosticsEnabled) {
      done([]);
      return;
    }
    if (!hasChromeApi(['storage', 'local', 'get'])) {
      done(recentDiagnostics.slice());
      return;
    }
    chrome.storage.local.get(DOWNLOAD_DIAGNOSTICS_STORAGE_KEY, (result) => {
      const stored =
        result && Array.isArray(result[DOWNLOAD_DIAGNOSTICS_STORAGE_KEY])
          ? result[DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]
          : [];
      if (stored.length) {
        recentDiagnostics = stored.slice(0, MAX_DOWNLOAD_DIAGNOSTICS);
      }
      done(recentDiagnostics.slice());
    });
  }

  function clearDownloadDiagnostics(callback?: () => void) {
    recentDiagnostics = [];
    if (!hasChromeApi(['storage', 'local', 'set'])) {
      if (typeof callback === 'function') callback();
      return;
    }
    chrome.storage.local.set(
      {
        [DOWNLOAD_DIAGNOSTICS_STORAGE_KEY]: [],
      },
      () => {
        consumeLastError();
        if (typeof callback === 'function') callback();
      },
    );
  }

  function truncateDiagnosticValue(value: unknown, maxLength?: number): string {
    const text = String(value || '');
    const max = maxLength || 240;
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
  }

  function downloadItemSummary(downloadItem: DownloadLike | null | undefined) {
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

  function metadataSummary(metadata: StoredMetadata | null | undefined) {
    return {
      source: truncateDiagnosticValue(metadata && metadata.source, 80),
      titleMain: truncateDiagnosticValue(metadata && metadata.titleMain, 180),
      authors: Array.isArray(metadata && metadata.authors)
        ? (metadata as { authors: unknown[] }).authors.slice(0, 4).map((name) => truncateDiagnosticValue(name, 60))
        : [],
      year: truncateDiagnosticValue(metadata && metadata.year, 20),
      journalName: truncateDiagnosticValue(metadata && metadata.journalName, 120),
      publisher: truncateDiagnosticValue(metadata && metadata.publisher, 120),
    };
  }

  function contextDiagnosticSummary(entry: ContextEntry | null | undefined, score?: number | null) {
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

  function skipReason(downloadItem: DownloadLike | null | undefined): string {
    if (settingsCache.enabled === false) {
      return 'disabled';
    }
    if (isBlacklistedDownload(downloadItem)) {
      return 'blacklisted';
    }
    if (!downloadValues(downloadItem).some((value) => isAcademicSite(value))) {
      return 'not-academic';
    }
    return 'not-candidate';
  }

  function recordDownloadDiagnostic(detail: DiagnosticInput) {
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
      contextCount: store.pendingContexts.length,
    };
    recentDiagnostics.unshift(diagnostic);
    recentDiagnostics = recentDiagnostics.slice(0, MAX_DOWNLOAD_DIAGNOSTICS);
    persistDiagnostics();
    return diagnostic;
  }

  function isBlacklistedDownload(downloadItem: DownloadLike | null | undefined): boolean {
    if (!downloadItem) {
      return false;
    }
    if (downloadValues(downloadItem).some((value) => isBlacklistedSite(value))) {
      return true;
    }
    const extensionName = String(downloadItem.byExtensionName || '');
    return /국가유산\s*보고서\s*파일명\s*정리|archreport/i.test(extensionName);
  }

  function isPotentialPaperDownload(downloadItem: DownloadLike | null | undefined): boolean {
    if (!downloadItem || isBlacklistedDownload(downloadItem)) {
      return false;
    }
    // 서지 내보내기에도 일반 첨부와 같은 .xls·.xlsx·.txt가 쓰이므로 해당 경로만 제외한다.
    if (
      [downloadItem.url, downloadItem.finalUrl].some(
        (url) =>
          /^https?:\/\/(?:www\.)?riss\.kr\/ExportApply\.do(?:[?#]|$)/i.test(url ?? '') ||
          /^https?:\/\/(?:www\.)?dbpia\.(?:co\.kr|com)\/mylib\/quoteExcelDownload\/?(?:[?#]|$)/i.test(url ?? ''),
      )
    )
      return false;
    // 팝업의 .bib/.ris 내보내기처럼 우리가 직접 시작한 다운로드에는 개입하지 않는다.
    // 이름은 이미 그쪽에서 정했고, 여기서 다시 논문 파일명을 씌우면 확장자가 어긋난다.
    const ownId = typeof chrome !== 'undefined' && chrome.runtime ? chrome.runtime.id : '';
    if (ownId && downloadItem.byExtensionId === ownId) {
      return false;
    }
    // 2.9(PLAN.md S7): 문서(.pdf 등)일 때만 개입한다. .ris·.csv·이미지는 건드리지 않는다.
    // 형식을 알 수 없으면(이름에 확장자가 없고 MIME도 octet-stream 등) 등록 사이트의 다운로드일 때만 개입한다(.pdf가 붙는다).
    if (!typeAllowsRename(downloadItem, () => downloadValues(downloadItem).some((value) => isAcademicSite(value)))) {
      return false;
    }
    return (
      downloadValues(downloadItem).some((value) => isAcademicSite(value)) ||
      store.pendingContexts.some(
        (entry) => isTrustedPaperContext(entry.context) && hasExplicitContextMatch(entry.context, downloadItem),
      ) ||
      // 학교 프록시나 출판사 서버처럼 처음 보는 호스트라도, 논문 페이지(또는 그 페이지가 연
      // 뷰어 탭)에서 받은 문서 파일이면 논문으로 본다.
      (isDocumentDownload(downloadItem) && hasRelatedTrustedContext(downloadItem))
    );
  }

  // 2.4(PLAN.md S3): 서비스 워커가 dCollection 상세 페이지를 쿠키를 실어 가져와 정규식으로 파싱하던 마지막 수단을
  // 지웠다. 같은 일을 dCollection 페이지의 콘텐츠 스크립트가 다운로드 버튼을 누를 때 같은 출처로 미리 한다
  // (content-core.ts의 enrichDcollectionContextFromDetail).

  // 다운로드 시점에 "지금 사용자가 보고 있는 창/탭"을 확인한다.
  // tabId가 -1인 다운로드(팝업 창, window.open으로 연 원문 뷰어)에서는 sameTab 가산점이
  // 통째로 빠지기 때문에, 이 정보가 없으면 다른 창에 열어둔 논문 이름이 넘어올 수 있다.
  function collectFocusInfo(callback: (info: FocusInfo | null) => void) {
    // onDeterminingFilename은 suggest()를 부를 때까지 다운로드를 붙잡는다.
    // 콜백이 오지 않는 상황에서 다운로드가 멈추지 않도록, 한 번만 진행하고
    // 짧은 상한을 둔 뒤에는 포커스 정보 없이(기존 동작으로) 이어간다.
    let settled = false;
    const done = (info: FocusInfo | null) => {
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
        const activeTabIds = activeTabs
          .map((tab) => tab && tab.id)
          .filter((id): id is number => Number.isInteger(id) && (id as number) >= 0);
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

  function recordTabParent(childTabId: unknown, parentTabId: unknown, at: unknown) {
    if (!tabGraph.recordTabParent(graph, childTabId, parentTabId, at)) {
      return;
    }
    pruneTabGraph(Date.now());
    persistTabGraphSoon();
  }

  function recordTabTop(tabId: unknown, url: unknown, at: unknown) {
    if (tabGraph.recordTabTop(graph, tabId, url, at)) {
      persistTabGraphSoon();
    }
  }

  // 2.10b(PLAN.md S8.4 5번): 주소가 보이지 않는 페이지가 탭에 다 떴다(기록 규칙은 core/match/tab-graph의 recordHiddenTop).
  function recordHiddenTop(tabId: unknown, at?: unknown) {
    if (!validTabId(tabId)) {
      return;
    }
    const now = Number(at) || Date.now();
    tabGraph.recordHiddenTop(graph, tabId, now);
    clearPreviousPage(tabId, now);
    persistTabGraphSoon();
  }

  // 등록·허용 사이트는 원문 뷰어에서도 다운로드 정보를 쓰지만 일회성 정보는 그 문서에서만 쓴다.
  // 워커가 이동 이벤트로 깨어나면 복원된 정보도 지우고, 복원 중 새로 온 정보는 남긴다.
  function clearPreviousPage(tabId: number, at: number, url?: string, completed = false) {
    const clear = () => {
      const previous = (entry: ContextEntry) =>
        entry.tabId === tabId &&
        entry.context.capturedAt <= at &&
        (!url || !sameUrl(entry.context.pageUrl, url) || (completed && entry.context.trust === 'one-shot'));
      const before = store.pageContexts.length + store.pendingContexts.length;
      store.pageContexts = store.pageContexts.filter((entry) => !previous(entry));
      store.pendingContexts = store.pendingContexts.filter(
        (entry) => entry.context.trust !== 'one-shot' || !previous(entry),
      );
      if (before !== store.pageContexts.length + store.pendingContexts.length) persistContexts();
    };
    if (store.contextsRestored) clear();
    else restoreContexts(clear);
  }

  function chooseContextEntry(
    downloadItem: DownloadLike | null | undefined,
    nowValue?: unknown,
    focusInfo?: FocusInfo | null,
  ) {
    const match = selectContextMatch(downloadItem, nowValue, focusInfo);
    if (!match || !match.entry) {
      return null;
    }
    const bestEntry = Object.assign(match.entry, {
      diagnosticMatch: {
        score: match.score,
        reason: match.reason,
        itemId: match.itemId,
        contextId: match.contextId,
      },
    });
    // 원문 뷰어 팝업에서 재시도·부록 연속 다운로드를 지원하기 위해 컨텍스트를 즉시 삭제하지 않고
    // 소비 시각만 남긴다(탭 종료·페이지 이동·TTL 만료 시 정리되며, 저신뢰 시간 폴백 재사용만 막는다).
    bestEntry.consumedAt = Number(nowValue) || Date.now();
    persistContexts();
    return bestEntry;
  }

  function isRissSearchContext(entry: ContextEntry | null | undefined): boolean {
    const context = entry && entry.context;
    const source = context && (context.source || (context.metadata && context.metadata.source));
    const pageUrl = context && context.pageUrl;
    return source === PAPER_SOURCES.RISS && /\/search\/(?:Search|search|result|Result)/i.test(pageUrl || '');
  }

  function shouldWaitForRissEnrichment(
    entry: ContextEntry | null | undefined,
    downloadItem: DownloadLike | null | undefined,
    nowValue?: unknown,
  ): boolean {
    if (!entry || !isLikelyViewerDownload(downloadItem) || !isRissSearchContext(entry)) {
      return false;
    }
    const now = Number(nowValue) || Date.now();
    const age = contextAge(entry, now);
    return age >= 0 && age < 5000;
  }

  function chooseAfterRestore(
    downloadItem: DownloadLike | null | undefined,
    callback: (entry: ReturnType<typeof chooseContextEntry>) => void,
    focusInfo?: FocusInfo | null,
  ) {
    const entry = chooseContextEntry(downloadItem, undefined, focusInfo);
    if (entry || !contextArea()) {
      callback(entry);
      return;
    }
    restoreContexts(() => {
      callback(chooseContextEntry(downloadItem, undefined, focusInfo));
    });
  }

  function rememberContext(context: StoredContext | null | undefined, sender?: SenderLike | null) {
    if (!context || isBlacklistedSite(context.pageUrl) || !hasContextMetadata(context)) {
      return;
    }
    const tabId = sender && sender.tab && Number.isInteger(sender.tab.id) ? sender.tab.id : -1;
    const frameId = sender && Number.isInteger(sender.frameId) ? sender.frameId : 0;
    const next = Object.assign({}, context, {
      capturedAt: Number(context.capturedAt) || Date.now(),
    });
    // 사이트 UI 문구(검색 결과, 메뉴 등)가 제목에 섞여 들어오면 파일명을 오염시키므로
    // 저장 시 제목만 무효화한다. 컨텍스트 자체는 탭/호스트 매칭과 RISS 보강 대기에 필요하다.
    if (next.metadata && next.metadata.titleMain && !isUsableTitle(next.metadata.titleMain)) {
      next.metadata = Object.assign({}, next.metadata, { titleMain: '' });
    }
    const entry: ContextEntry = { context: next, tabId: tabId as number, frameId: frameId as number };
    store.pendingContexts.push(entry);
    store.pageContexts = store.pageContexts.filter((page) => page.tabId !== tabId || page.frameId !== frameId);
    store.pageContexts.push(entry);
    store.pageContexts = capContexts(store.pageContexts);
    cleanupContexts(Date.now());
    persistContexts();
    enrichContextWithCrossref(entry);
  }

  function findContextEntry(
    downloadItem: DownloadLike | null | undefined,
    callback: (entry: ReturnType<typeof chooseContextEntry>) => void,
    focusInfo?: FocusInfo | null,
  ) {
    if (isBlacklistedDownload(downloadItem)) {
      callback(null);
      return;
    }
    const finish = (entry: ReturnType<typeof chooseContextEntry>) => callback(entry);
    const now = Date.now();
    const first = selectContextEntry(downloadItem, now, focusInfo);
    // B14(PLAN.md 8절): 페이지가 뜬 직후의 다운로드는 콘텐츠 스크립트의 정보(로드 뒤 0.5초, 클릭 때)보다 결정이 먼저
    // 올 수 있다. 학술 사이트의 문서 다운로드인데 맞는 정보가 아직 없으면 한 번 짧게(CONTEXT_SETTLE_DELAY_MS) 기다린다.
    const mayArriveLate =
      !first && isDocumentDownload(downloadItem) && downloadValues(downloadItem).some((value) => isAcademicSite(value));
    if (mayArriveLate || shouldWaitForRissEnrichment(first, downloadItem, now)) {
      setTimeout(() => chooseAfterRestore(downloadItem, finish, focusInfo), CONTEXT_SETTLE_DELAY_MS);
      return;
    }
    chooseAfterRestore(downloadItem, finish, focusInfo);
  }

  // 새 탭·팝업이 어느 탭에서 열렸는지 기록한다. 예전에는 부모 컨텍스트를 5초 안에만
  // 복사해 두었기 때문에, 상세페이지를 읽다가 원문보기를 누르면 이름이 안 바뀌었다.
  // 이제는 관계만 기록하고, 다운로드 순간에 계보를 따라 올라가 부모의 논문 정보를 찾는다.
  function handleTabRelation(tab: ChromeTab | null | undefined) {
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
  function contextNeedsCrossref(metadata: StoredMetadata | null | undefined): boolean {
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
  function mergeCrossrefIntoMetadata(
    metadata: StoredMetadata | null | undefined,
    extra: StoredMetadata | null | undefined,
  ) {
    let changed = false;
    // 원본처럼 metadata가 있다고 보고 쓴다(contextNeedsCrossref를 통과한 정보만 들어온다).
    const target = metadata as StoredMetadata;
    // 3.10: Crossref가 채운 필드를 적어 팝업이 출처를 보이게 한다.
    const filled: string[] = [];
    Object.entries(extra || {}).forEach(([key, value]) => {
      if (key === 'authors') {
        const hasAuthors = Array.isArray(target.authors) && target.authors.length;
        if (!hasAuthors && Array.isArray(value) && value.length) {
          target.authors = value;
          filled.push(key);
          changed = true;
        }
        return;
      }
      if (value && !target[key]) {
        target[key] = value;
        filled.push(key);
        changed = true;
      }
    });
    if (filled.length) {
      const previous = Array.isArray(target.crossrefFields) ? (target.crossrefFields as string[]) : [];
      target.crossrefFields = Array.from(new Set([...previous, ...filled]));
    }
    return changed;
  }

  // 컨텍스트는 페이지의 클릭마다 담기므로 같은 DOI를 반복 조회할 수 있다.
  // 공개 API에 대한 예의이자 낭비 방지 차원에서 최근 조회한 DOI는 건너뛴다.
  const crossrefQueriedDois = new Map<unknown, number>();
  const CROSSREF_REQUERY_INTERVAL_MS = 10 * 60 * 1000;

  function shouldQueryCrossref(doi: unknown, now?: unknown): boolean {
    const at = crossrefQueriedDois.get(doi);
    if (at && (now as number) - at < CROSSREF_REQUERY_INTERVAL_MS) {
      return false;
    }
    if (crossrefQueriedDois.size > 100) {
      crossrefQueriedDois.clear();
    }
    crossrefQueriedDois.set(doi, now as number);
    return true;
  }

  function enrichContextWithCrossref(entry: { context?: StoredContext } | null | undefined) {
    if (settingsCache.useCrossref !== true || typeof fetch !== 'function') {
      return;
    }
    const metadata = entry && entry.context && entry.context.metadata;
    if (!contextNeedsCrossref(metadata)) {
      return;
    }
    // contextNeedsCrossref를 통과했으면 metadata와 DOI가 있다.
    const doi = (metadata as StoredMetadata).doi as string;
    if (!shouldQueryCrossref(doi, Date.now())) {
      return;
    }
    // 요청에 담기는 건 DOI뿐이다(쿠키 없음, 응답 1MB 상한, 시간 제한: core/net/crossref-fetch).
    fetchCrossrefWork(doi, { timeoutMs: CROSSREF_FETCH_TIMEOUT_MS })
      .then((result) => {
        if (!result.ok) {
          return;
        }
        // 4.4: 페이지 글의 언어로 제목을 나눈다(영어 논문의 "A = B: …"를 대등제목으로 자르지 않게).
        const work = parseCrossrefWork(result.payload, (metadata as StoredMetadata).language);
        if (mergeCrossrefIntoMetadata(metadata, work)) {
          persistContexts();
        }
      })
      .catch(() => undefined);
  }

  // 닫힌 탭의 컨텍스트는 더 매칭될 이유가 없다. TTL(30분)을 기다리는 동안
  // 스토리지에 남아 진단 로그와 폴백 후보를 어지럽히므로 즉시 지운다.
  function forgetTabContexts(tabId: number) {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return;
    }
    if (!store.contextsRestored && store.restoreInFlight) {
      store.forgottenTabsDuringRestore.add(tabId);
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
          [
            contextStore.RECENT_CONTEXTS_STORAGE_KEY,
            contextStore.PAGE_CONTEXTS_STORAGE_KEY,
            contextStore.TAB_GRAPH_STORAGE_KEY,
          ],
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
          clearPreviousPage(tabId, Date.now(), changeInfo.url);
          recordTabTop(tabId, changeInfo.url, Date.now());
        } else if (changeInfo?.status === 'complete' && tab?.url) {
          // 같은 주소 새로고침은 url 변경 없이 완료될 수 있다. 현재 문서에서 수집한 일반 서지는 유지한다.
          clearPreviousPage(tabId, Date.now(), tab.url, true);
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
        if (areaName === 'local' && changes[DIAGNOSTICS_ENABLED_STORAGE_KEY]) {
          diagnosticsEnabled = Boolean(changes[DIAGNOSTICS_ENABLED_STORAGE_KEY].newValue);
          if (!diagnosticsEnabled) {
            recentDiagnostics = [];
          }
          return;
        }
        if (areaName !== 'sync' || !Object.keys(changes || {}).some(isRuntimeSettingsKey)) {
          return;
        }
        loadSettings();
      });
    }

    // onMessage와 onDeterminingFilename은 엔트리포인트가 한 곳에서 등록한다(src/entrypoints/background.ts).
    // onMessageExternal(공존 프로토콜)은 두 확장을 합치면서 없앴다.
  }

  function onMessage(
    message: Record<string, unknown> | null | undefined,
    sender: SenderLike | null | undefined,
    sendResponse: (response?: unknown) => void,
  ) {
    // 1.13: 공존 프로토콜(coop.js)을 없애면서 COOP_STATUS 응답도 없앴다.
    // 5.5: 학습한 사이트 어댑터의 저장소(관문을 지난 메시지만 온다)
    if (message) {
      const handled = handleUserAdapterMessage(message, sendResponse);
      if (handled !== null) return handled;
    }
    if (message && message.type === PAPER_MESSAGES.DOWNLOAD_CONTEXT) {
      rememberContext(message.context as StoredContext | undefined, sender);
      return false;
    }
    if (message && message.type === PAPER_MESSAGES.GET_TAB_PAGE_INFO) {
      restoreContexts(() => {
        const viewer = collectionViewerId(message.viewerUrl) ? message.viewerUrl : undefined;
        const entries = store.pageContexts.filter(
          (entry) =>
            isTrustedPaperContext(entry.context) &&
            (viewer ? matchesCollectionViewer(entry.context.pageUrl, viewer) : entry.tabId === message.tabId),
        );
        entries.sort((a, b) => b.context.capturedAt - a.context.capturedAt);
        if (!entries.length) {
          sendResponse({ success: false });
          return;
        }
        // 3.10: 고친 값을 얹은 서지와 함께 원래 값·고친 값·필드별 출처·논문 열쇠를 준다(팝업이 출처를 보이고 되돌린다).
        loadCommittedEdits((loaded) => {
          if (!loaded) {
            sendResponse({ success: false, reason: 'storage-unavailable' });
            return;
          }
          const context = (entries[0] as ContextEntry).context;
          const entry = entries[0] as ContextEntry;
          const viewer = findRissListViewer(graph, entry.tabId, context);
          const layered = layeredMetadata(context);
          const edits = layered.edits || {};
          // 팝업의 "원래 값"은 AI 추정까지 얹은 값이다(고친 값을 되돌리면 추정으로 돌아간다). 출처는 칸마다 llm으로 보인다.
          sendResponse({
            success: true,
            academic: true,
            metadata: layered.metadata,
            original: layered.estimated,
            edits,
            sources: fieldSources(layered.estimated, edits, layered.filled),
            // 5.11: AI 추정을 만든 쪽(내장이면 팝업이 "외부 모델로 다시 시도"를 보인다)
            ...(layered.filled.length && layered.estimateProvider
              ? { estimateProvider: layered.estimateProvider }
              : {}),
            pageUrl: context.pageUrl,
            paperKey: paperKeyOf(context as Parameters<typeof paperKeyOf>[0], extractPaperId),
            ...(typeof context.rissThesisDetailUrl === 'string' ? { rissListThesis: true } : {}),
            ...(viewer ? { rissViewerTabId: viewer.id, rissViewerUrl: viewer.url } : {}),
          });
        });
      });
      return true;
    }
    if (message && message.type === PAPER_MESSAGES.SET_USER_EDITS) {
      const edits = parseUserEdits(message.edits);
      const target = (message.target || {}) as {
        paperKey?: unknown;
        pageUrl?: unknown;
        doi?: unknown;
        title?: unknown;
      };
      if (!edits) {
        sendResponse({ success: false });
        return false;
      }
      saveUserEdits(target, edits, sendResponse);
      return true;
    }
    if (message && message.type === PAPER_MESSAGES.GET_LLM_ESTIMATE) {
      // 5.4: 백그라운드에 페이지 정보가 없는 논문(제목이 없어 첫 정보를 보내지 않은 페이지)의 AI 추정. 팝업이 페이지 값에 얹는다.
      const key = estimateKeyOf(message.target);
      if (!key) {
        sendResponse({ success: false });
        return false;
      }
      loadCommittedEdits((loaded) =>
        sendResponse(
          loaded
            ? {
                success: true,
                fields: (llmEstimates && llmEstimates[key]?.fields) || {},
                ...(llmEstimates?.[key]?.provider ? { provider: llmEstimates[key]?.provider } : {}),
              }
            : { success: false },
        ),
      );
      return true;
    }
    if (message && message.type === PAPER_MESSAGES.SET_LLM_ESTIMATE) {
      // 5.4: 팝업의 "AI로 서지 추정" 결과. 열쇠는 고친 값과 같은 규칙(탭 정보의 paperKey, 없으면 주소·DOI·원래 제목).
      const key = estimateKeyOf(message.target);
      if (!key) {
        sendResponse({ success: false });
        return false;
      }
      saveLlmEstimate(key, message.fields, (ok) => sendResponse({ success: ok, paperKey: key }), message.provider);
      return true;
    }
    if (message && message.type === PAPER_MESSAGES.GET_DOWNLOAD_DIAGNOSTICS) {
      loadDiagnostics((diagnostics) => {
        sendResponse({ success: true, enabled: diagnosticsEnabled, diagnostics });
      });
      return true;
    }
    if (message && message.type === PAPER_MESSAGES.CLEAR_DOWNLOAD_DIAGNOSTICS) {
      clearDownloadDiagnostics(() => {
        sendResponse({ success: true, enabled: diagnosticsEnabled });
      });
      return true;
    }
    if (message && message.type === PAPER_MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED) {
      setDiagnosticsEnabled(message.enabled, (enabled) => {
        sendResponse({ success: true, enabled });
      });
      return true;
    }
    return false;
  }

  // 이 확장이 이 다운로드에 붙이고 싶은 이름을 정한다. callback({ filename, conflictAction } | undefined)
  // 같은 다운로드에 대해 coop.js가 한 번만 부른다(자기 리스너와 상대 확장의 문의가 결과를 공유).
  function decidePaperFilename(rawDownloadItem: DownloadLike, callback: (suggestion?: unknown) => void) {
    let finished = false;
    let downloadItem = rawDownloadItem;
    const done = (suggestion?: unknown) => {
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
        // B11(3.10): 고친 서지를 저장된 논문 정보와 함께(나란히) 읽어 둔다. 이름을 지을 때 기다리지 않게 한다.
        loadUserEdits(() => undefined);
        restoreContexts(() => {
          if (finished) return;
          downloadItem = withResolvedTab(rawDownloadItem);
          // 2.10b: 탭을 찾지 못한 문서 다운로드는 포커스 조회를 먼저 해 지금 보고 있는 탭을 다운로드의 탭으로 쓴다.
          // 포커스 조회는 원래도 결정 경로에 있던 대기(700ms 상한)라 새 대기가 아니다.
          const focusFirst = mayNeedFocusedTab(downloadItem);
          const afterFocus = (focusInfo: FocusInfo | null) => {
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
                let unavailable: boolean;
                try {
                  unavailable = Boolean(
                    settingsCache.enabled === false ||
                    !entry ||
                    !entry.context ||
                    !entry.context.metadata ||
                    options.siteDisabled?.(entry.context.pageUrl),
                  );
                } catch {
                  done();
                  return;
                }
                if (unavailable || !entry) {
                  recordDownloadDiagnostic({ status: 'no-context', reason: 'no-matching-metadata', downloadItem });
                  done();
                  return;
                }
                // B11(3.10): 팝업에서 고친 서지를 읽은 뒤 짓는다(session, 깨어난 직후에도 남아 있다).
                loadCommittedEdits((loaded) => {
                  if (finished) return;
                  if (!loaded) {
                    done();
                    return;
                  }
                  try {
                    const filename = renderDownloadFilename(entry, downloadItem, rawDownloadItem);
                    recordDownloadDiagnostic({
                      status: 'renamed',
                      reason: entry.diagnosticMatch.reason,
                      downloadItem,
                      entry,
                      suggestedFilename: filename,
                    });
                    done(filename ? { filename, conflictAction: 'uniquify' } : undefined);
                  } catch (_error) {
                    done();
                  }
                });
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
        return store.pendingContexts;
      },
      get recentDiagnostics() {
        return recentDiagnostics;
      },
      reset() {
        contextStore.resetContextStore(store);
        recentDiagnostics = [];
        diagnosticsEnabled = false;
        userEdits = null;
        settingsCache = defaultPaperSettings();
      },
      setDiagnosticsEnabled(enabled: unknown) {
        diagnosticsEnabled = Boolean(enabled);
      },
      setSettings(settings: Partial<PaperSettings>) {
        settingsCache = withPaperSettings(settings);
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
    saveLlmEstimate,
    estimateKeyOf,
    hasLlmEstimate,
  };
}
