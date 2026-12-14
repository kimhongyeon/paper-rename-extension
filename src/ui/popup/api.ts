// 팝업이 쓰는 브라우저 기능 (PLAN.md 9.5, 3.10). 화면 컴포넌트는 이 인터페이스만 알고, 테스트는 가짜를 넘긴다.
import {
  viewerKey,
  viewerSuggestion,
  collectionViewerId,
  matchesCollectionViewer,
} from '../../core/download/viewer-pdf';
import { campusPdfId, isRissThesis } from '../../core/download/riss-viewer';
import { browser } from 'wxt/browser';
import { browserAiApi } from '../options/ai-api';
import { fieldSources, type DisplaySource, type EditablePaperField, type UserEdits } from '../../core/match/user-edits';
import { LLM_MESSAGES, PAPER_MESSAGES, REPORT_MESSAGES } from '../../core/messaging/messages';
import {
  applyLlmEstimates,
  isEstimateProvider,
  parseLlmEstimates,
  type EstimateProvider,
  type LlmEstimates,
} from '../../core/match/llm-estimates';
import type { LlmRunReason } from '../../core/llm/run-task';
import { estimateFieldsOf, type ExtractBibResult } from '../../core/llm/tasks/extract-bib';
import { injectContentScript, ONE_SHOT_RETRIES, ONE_SHOT_RETRY_MS, type ScriptingApi } from '../../core/ui/one-shot';
import { allowedSitePatterns, normalizeAllowedSites, sameUrl } from '../../core/sites/site-policy';
import { ALLOWED_SITES_KEY } from '../../core/sites/allowed-sites';
import { siteAccessFor } from '../../core/ui/site-access';
import { picksOf, type LearnAdapterOutput } from '../../core/llm/tasks/learn-adapter';
import { userAdapterHostOf, type LearnableField, type LearnedAdapter } from '../../core/sites/user-adapter';
import {
  AUTO_FIX_LOG_KEY,
  AUTO_FIX_STORAGE_KEY,
  autoFixAlert,
  parseAutoFixLog,
  parseAutoFixSettings,
} from '../../core/library/auto-fix';
import { createFolderStore, folderAccess } from '../../core/library/folder-store';
import { isUsableReportMeta, type PaperMeta, type ReportMeta } from './format';

export interface ActiveTab {
  openerTabId?: number;
  id?: number;
  url?: string;
}

export interface PaperInfo {
  /** 고친 값을 얹지 않은 원래 서지 */
  original: PaperMeta;
  edits: UserEdits;
  sources: Partial<Record<EditablePaperField, DisplaySource>>;
  /** 고친 값을 보낼 때 논문을 가리키는 주소 */
  pageUrl: string;
  /** 백그라운드가 정한 논문 열쇠(있으면 고친 값을 보낼 때 그대로 돌려준다) */
  paperKey?: string;
  /** 학술 페이지로 판정했는가(아니면 직접 입력 안내) */
  academic: boolean;
  pdfViewer?: ActiveTab;
  /** 5.11: AI 추정을 만든 쪽(내장이면 "외부 모델로 다시 시도"를 보인다) */
  estimateProvider?: EstimateProvider;
}

/** 고친 값을 보낼 논문 */
export interface EditTarget {
  paperKey?: string;
  pageUrl: string;
  doi?: string;
  title?: string;
}

/** 내장·외부 모델을 쓸 수 있는가(5.4 단추의 비활성 이유) */
export interface LlmAvailability {
  available: boolean;
  reason?: LlmRunReason;
  /** 5.11: 외부 모델을 쓸 수 있는가 */
  externalAvailable?: boolean;
  externalLocked?: boolean;
  preferExternal?: boolean;
  missingOrigin?: string;
}

/** "AI로 서지 추정" 결과: 저장할 칸(논문 메타데이터 이름) 또는 이유. no-text는 페이지 글을 읽지 못함 */
export type EstimateResult =
  { ok: true; fields: LlmEstimates; provider: EstimateProvider } | { ok: false; reason: LlmRunReason | 'no-text' };

/** "이 사이트 학습"을 할 수 있는가(5.5): 등록·허용 사이트만. learned는 이미 학습한 규칙이 있는지 */
export interface LearnState {
  access: 'learnable' | 'not-allowed' | 'unsupported';
  learned: boolean;
}

/** "이 사이트 학습" 결과: 만든 규칙과 이 페이지에서 읽은 값, 또는 이유 */
export type LearnResult =
  | { ok: true; adapter: LearnedAdapter; preview: Partial<Record<LearnableField, string>> }
  | { ok: false; reason: LlmRunReason | 'no-outline' | 'nothing-found' | 'stale' | 'invalid' };

export interface PopupApi {
  activeTab(): Promise<ActiveTab>;
  paperInfo(tab: ActiveTab): Promise<PaperInfo>;
  saveEdits(target: EditTarget, edits: UserEdits): Promise<boolean>;
  llmStatus(): Promise<LlmAvailability>;
  requestPermission(origin: string): Promise<boolean>;
  unlockVault(password: string): Promise<boolean>;
  /** prefer 'external'(5.11): 외부 모델로만 */
  estimateBib(tab: ActiveTab, prefer?: 'external' | 'builtin'): Promise<EstimateResult>;
  saveEstimate(target: EditTarget, fields: LlmEstimates, provider?: EstimateProvider): Promise<boolean>;
  learnState(tab: ActiveTab): Promise<LearnState>;
  learnSite(tab: ActiveTab): Promise<LearnResult>;
  /** 학습한 규칙을 저장한다(null이면 지운다). 저장하면 페이지의 콘텐츠 스크립트가 다시 받는다 */
  saveLearned(tab: ActiveTab, adapter: LearnedAdapter | null): Promise<boolean>;
  reportInfo(tab: ActiveTab): Promise<ReportMeta | null>;
  copyText(text: string): Promise<boolean>;
  saveViewerPdf(tab: ActiveTab, filename: string): Promise<boolean>;
  saveTextFile(filename: string, text: string): Promise<boolean>;
  openOptions(): void;
  /** 6.9 자동 보정이 켜져 있는데 폴더 권한이 없으면 알림(없으면 null). 시험 가짜는 빼도 된다 */
  autoFixAlert?(): Promise<{ skipped: number } | null>;
  /** 옵션의 "폴더 정리" 탭을 연다 */
  openLibrary?(): void;
  openSites?(): void;
}

const EMPTY: PaperMeta = { authors: [] };

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 콘텐츠 스크립트에 직접 묻는다. 없으면(미등록 사이트) 지금의 activeTab으로 한 번 넣고 다시 묻는다(S8.2). */
async function askPage(tabId: number): Promise<{ academic?: boolean; success?: boolean; metadata?: PaperMeta } | null> {
  const ask = () =>
    browser.tabs.sendMessage(tabId, { type: PAPER_MESSAGES.GET_PAGE_INFO }, { frameId: 0 }) as Promise<{
      academic?: boolean;
      success?: boolean;
      metadata?: PaperMeta;
    } | null>;
  try {
    return await ask();
  } catch {
    // 콘텐츠 스크립트가 없다.
  }
  if (!(await injectContentScript(browser as unknown as ScriptingApi, tabId))) return null;
  for (let attempt = 0; attempt < ONE_SHOT_RETRIES; attempt++) {
    await delay(ONE_SHOT_RETRY_MS);
    try {
      return await ask();
    } catch {
      // 아직 준비되지 않았다.
    }
  }
  return null;
}

async function isViewerPdf(tab: ActiveTab) {
  if (tab.id === undefined || !tab.url || !/^https?:\/\//i.test(tab.url)) return false;
  try {
    const [frame] = await browser.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['/pdf-viewer.js'],
    });
    return frame?.result === tab.url;
  } catch {
    return false;
  }
}

async function saveViewerPdf(tab: ActiveTab, filename: string) {
  if (!(await isViewerPdf(tab)) || !tab.url) return false;
  const url = tab.url.split('#')[0]!;
  const pending = { filename, time: Date.now() };
  if (!viewerSuggestion(pending, 'application/pdf')) return false;
  const key = await viewerKey(url);
  try {
    await browser.storage.session.set({ [key]: pending });
    await browser.downloads.download({ url, conflictAction: 'uniquify', saveAs: false });
    return true;
  } catch {
    await browser.storage.session.remove(key).catch(() => undefined);
    return false;
  }
}

async function findViewer(tab: ActiveTab, pageUrl: string): Promise<ActiveTab | undefined> {
  if ((matchesCollectionViewer(pageUrl, tab.url) || pageUrl === tab.url) && (await isViewerPdf(tab))) return tab;
  // 상세 탭 자체가 PDF가 아니어도 별도 창에 같은 자료가 열려 있을 수 있다.
  if (!/^https:\/\/(?:[\w-]+\.)*dcollection\.net\/srch\/srchDetail\/\d+(?:[?#]|$)/.test(pageUrl)) return undefined;
  const { origin } = new URL(pageUrl);
  if (!tab.url?.startsWith(origin + '/')) return undefined;
  const tabs = await browser.tabs.query({ url: origin + '/public_resource/pdf/*' }).catch(() => []);
  const viewer = tabs.find((t) => matchesCollectionViewer(pageUrl, t.url));
  return viewer && (await isViewerPdf(viewer)) ? { id: viewer.id, url: viewer.url } : undefined;
}

// 원문에서 팝업을 열면 activeTab으로 충분하다. RISS에서 열면 Chrome이 주소를
// 공개한 대학 PDF 창만 검사한다. 호스트 권한을 새로 요청하지 않는다.
async function rissPair(tab: ActiveTab) {
  const fromPdf = !!campusPdfId(tab.url);
  const detail = fromPdf && tab.openerTabId !== undefined ? await browser.tabs.get(tab.openerTabId) : tab;
  if (detail.id === undefined || !isRissThesis(detail.url)) return;
  const candidates = fromPdf ? [tab] : await browser.tabs.query({ url: 'https://*.ac.kr/public_resource/pdf/*' });
  const opened = candidates.filter((t) => t.openerTabId === detail.id && campusPdfId(t.url));
  if (!opened.length) return;
  const response = await browser.tabs.sendMessage(detail.id, { type: PAPER_MESSAGES.GET_PAGE_INFO }, { frameId: 0 });
  if (!response?.thesisId || !sameUrl(response.detailUrl, detail.url)) return;
  const matches = opened.filter((t) => campusPdfId(t.url) === response.thesisId);
  const viewer = matches[0];
  if (matches.length !== 1 || !viewer || !(await isViewerPdf(viewer))) return;
  return { detail, viewer: { id: viewer.id, url: viewer.url } };
}

async function paperInfo(tab: ActiveTab): Promise<PaperInfo> {
  const pair = await rissPair(tab).catch(() => undefined);
  if (pair) {
    const info = await readPaperInfo(pair.detail);
    if (info.academic && sameUrl(info.pageUrl, pair.detail.url)) return { ...info, pdfViewer: pair.viewer };
    if (pair.detail === tab) return info;
  }
  return readPaperInfo(tab);
}

async function readPaperInfo(tab: ActiveTab): Promise<PaperInfo> {
  const url = tab.url || '';
  const manual: PaperInfo = {
    original: { ...EMPTY, pageUrl: url },
    edits: {},
    sources: {},
    pageUrl: url,
    academic: false,
  };
  if (!Number.isInteger(tab.id)) return manual;
  const tabId = tab.id as number;
  // 1) 백그라운드가 모아 둔 정보(고친 값·출처 포함)
  try {
    const stored = (await browser.runtime.sendMessage({
      type: PAPER_MESSAGES.GET_TAB_PAGE_INFO,
      tabId,
      ...(collectionViewerId(url) ? { viewerUrl: url } : {}),
    })) as {
      success?: boolean;
      original?: PaperMeta;
      metadata?: PaperMeta;
      edits?: UserEdits;
      sources?: PaperInfo['sources'];
      pageUrl?: string;
      paperKey?: string;
      estimateProvider?: unknown;
    } | null;
    if (stored && stored.success) {
      const original = stored.original || stored.metadata || EMPTY;
      return {
        original,
        edits: stored.edits || {},
        sources: stored.sources || fieldSources(original, stored.edits),
        pageUrl: stored.pageUrl || String(original.pageUrl || url),
        paperKey: stored.paperKey,
        academic: true,
        pdfViewer: await findViewer(tab, stored.pageUrl || String(original.pageUrl || url)),
        ...(isEstimateProvider(stored.estimateProvider) ? { estimateProvider: stored.estimateProvider } : {}),
      };
    }
  } catch {
    // 백그라운드가 답하지 않으면 페이지에 묻는다.
  }
  // 2) 페이지에 직접(2.10, S8.2)
  const page = await askPage(tabId);
  if (!page || page.academic !== true || !page.success || !page.metadata) {
    return manual;
  }
  // 5.4: 백그라운드에 페이지 정보가 없는 논문(제목이 없는 페이지 등)도 저장된 AI 추정을 얹어 보인다.
  const pageUrl = String(page.metadata.pageUrl || url);
  const estimate = await storedEstimate({
    pageUrl,
    doi: typeof page.metadata.doi === 'string' ? page.metadata.doi : undefined,
    title: typeof page.metadata.titleMain === 'string' ? page.metadata.titleMain : '',
  });
  const layered = applyLlmEstimates(page.metadata, estimate?.fields);
  return {
    pdfViewer: await findViewer(tab, pageUrl),
    original: layered.metadata,
    edits: {},
    sources: fieldSources(layered.metadata, {}, layered.filled),
    pageUrl,
    academic: true,
    ...(layered.filled.length && estimate?.provider ? { estimateProvider: estimate.provider } : {}),
  };
}

async function storedEstimate(
  target: EditTarget,
): Promise<{ fields: LlmEstimates | null; provider?: EstimateProvider } | null> {
  try {
    const response = (await browser.runtime.sendMessage({ type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target })) as {
      success?: boolean;
      fields?: unknown;
      provider?: unknown;
    } | null;
    if (!response?.success) return null;
    return {
      fields: parseLlmEstimates(response.fields),
      ...(isEstimateProvider(response.provider) ? { provider: response.provider } : {}),
    };
  } catch {
    return null;
  }
}

async function llmStatus(): Promise<LlmAvailability> {
  try {
    const status = (await browser.runtime.sendMessage({ type: LLM_MESSAGES.STATUS })) as LlmAvailability | null;
    const state = status && !status.externalAvailable ? await browserAiApi.state() : null;
    const permission = state?.permission;
    return status
      ? {
          available: Boolean(status.available),
          ...(status.reason ? { reason: status.reason } : {}),
          externalAvailable: Boolean(status.externalAvailable),
          externalLocked: Boolean(status.externalLocked),
          preferExternal: Boolean(state?.config.preferExternal ?? status.preferExternal),
          ...(permission && !permission.granted ? { missingOrigin: permission.origin } : {}),
        }
      : { available: false, reason: 'error' };
  } catch {
    return { available: false, reason: 'error' };
  }
}

/** 페이지 글(맨 위 프레임) → llm-run(서지 추출) → 저장할 칸. 모델은 백그라운드가 부른다(사용자 실행) */
async function estimateBib(tab: ActiveTab, prefer?: 'external' | 'builtin'): Promise<EstimateResult> {
  if (!Number.isInteger(tab.id)) return { ok: false, reason: 'no-text' };
  let text: string;
  try {
    const response = (await browser.tabs.sendMessage(
      tab.id as number,
      { type: PAPER_MESSAGES.GET_PAGE_TEXT },
      { frameId: 0 },
    )) as {
      success?: boolean;
      text?: string;
    } | null;
    text = response?.success ? String(response.text || '') : '';
  } catch {
    text = '';
  }
  if (!text.trim()) return { ok: false, reason: 'no-text' };
  try {
    const result = (await browser.runtime.sendMessage({
      type: LLM_MESSAGES.RUN,
      task: 'extract-bib',
      input: { text, ...(tab.url ? { url: tab.url } : {}) },
      ...(prefer ? { prefer } : {}),
    })) as { ok?: boolean; value?: unknown; reason?: LlmRunReason; provider?: string } | null;
    if (!result?.ok) return { ok: false, reason: result?.reason ?? 'error' };
    const fields = parseLlmEstimates(estimateFieldsOf(result.value as ExtractBibResult));
    const provider: EstimateProvider = result.provider === 'chrome-builtin' ? 'builtin' : 'external';
    return fields && Object.keys(fields).length
      ? { ok: true, fields, provider }
      : { ok: false, reason: 'invalid-output' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

async function saveEstimate(target: EditTarget, fields: LlmEstimates, provider?: EstimateProvider): Promise<boolean> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: PAPER_MESSAGES.SET_LLM_ESTIMATE,
      target,
      fields,
      ...(provider ? { provider } : {}),
    })) as {
      success?: boolean;
    } | null;
    return Boolean(response?.success);
  } catch {
    return false;
  }
}

async function learnState(tab: ActiveTab): Promise<LearnState> {
  const items = await browser.storage.sync.get(ALLOWED_SITES_KEY).catch(() => ({}) as Record<string, unknown>);
  const sites = normalizeAllowedSites((items as Record<string, unknown>)[ALLOWED_SITES_KEY]);
  const granted = new Map<string, boolean>();
  for (const site of sites)
    granted.set(
      site.origin,
      await browser.permissions.contains({ origins: allowedSitePatterns(site.origin) }).catch(() => false),
    );
  const access = siteAccessFor(tab.url, sites, (origin) => granted.get(origin) === true);
  const host = userAdapterHostOf(tab.url);
  const state: LearnState['access'] =
    !host || access.state === 'unsupported'
      ? 'unsupported'
      : access.state === 'registered' || access.state === 'allowed'
        ? 'learnable'
        : 'not-allowed';
  let learned = false;
  if (state === 'learnable') {
    try {
      const response = (await browser.runtime.sendMessage({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS })) as {
        adapters?: Array<{ host?: string }>;
      } | null;
      learned = Boolean(response?.adapters?.some((entry) => entry.host === host));
    } catch {
      learned = false;
    }
  }
  return { access: state, learned };
}

/** 페이지 개요(맨 위 프레임) → llm-run(learn-adapter, 번호 고르기) → 콘텐츠 스크립트가 규칙을 만들어 이 페이지에 적용 */
async function learnSite(tab: ActiveTab): Promise<LearnResult> {
  if (!Number.isInteger(tab.id)) return { ok: false, reason: 'no-outline' };
  const tabId = tab.id as number;
  type Outline = { success?: boolean; outlineId?: number; outline?: string };
  let outline: Outline | null;
  try {
    outline = (await browser.tabs.sendMessage(
      tabId,
      { type: PAPER_MESSAGES.GET_PAGE_OUTLINE },
      { frameId: 0 },
    )) as Outline | null;
  } catch {
    outline = null;
  }
  if (!outline?.success || !outline.outline) return { ok: false, reason: 'no-outline' };
  let picks;
  try {
    const result = (await browser.runtime.sendMessage({
      type: LLM_MESSAGES.RUN,
      task: 'learn-adapter',
      input: { outline: outline.outline, ...(tab.url ? { url: tab.url } : {}) },
    })) as { ok?: boolean; value?: unknown; reason?: LlmRunReason } | null;
    if (!result?.ok) return { ok: false, reason: result?.reason ?? 'error' };
    picks = picksOf(result.value as LearnAdapterOutput);
  } catch {
    return { ok: false, reason: 'error' };
  }
  try {
    const built = (await browser.tabs.sendMessage(
      tabId,
      { type: PAPER_MESSAGES.BUILD_LEARNED_ADAPTER, outlineId: outline.outlineId, picks },
      { frameId: 0 },
    )) as
      | { success: true; adapter: LearnedAdapter; preview: Partial<Record<LearnableField, string>> }
      | { success: false; reason?: 'nothing-found' | 'stale' | 'invalid' }
      | null;
    if (!built) return { ok: false, reason: 'error' };
    return built.success
      ? { ok: true, adapter: built.adapter, preview: built.preview }
      : { ok: false, reason: built.reason ?? 'nothing-found' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

async function saveLearned(tab: ActiveTab, adapter: LearnedAdapter | null): Promise<boolean> {
  if (!tab.url) return false;
  try {
    const response = (await browser.runtime.sendMessage({
      type: PAPER_MESSAGES.SET_USER_ADAPTER,
      pageUrl: tab.url,
      adapter,
    })) as { success?: boolean } | null;
    if (!response?.success) return false;
  } catch {
    return false;
  }
  if (Number.isInteger(tab.id))
    void browser.tabs
      .sendMessage(tab.id as number, { type: PAPER_MESSAGES.USER_ADAPTER_CHANGED })
      .catch(() => undefined);
  return true;
}

async function saveEdits(target: EditTarget, edits: UserEdits): Promise<boolean> {
  try {
    const response = (await browser.runtime.sendMessage({ type: PAPER_MESSAGES.SET_USER_EDITS, target, edits })) as {
      success?: boolean;
    } | null;
    return Boolean(response && response.success);
  } catch {
    return false;
  }
}

function sameOrigin(left: string, right: string): boolean {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}

/**
 * 보고서 정보. legacy 보고서 옵션(setupCitation)과 같은 순서다: session의 reportMetadata_<탭>(B7)이 지금 탭과
 * 같은 주소(e-minwon은 출처)일 때 쓰고, 없으면 콘텐츠 스크립트에 묻는다. e-minwon은 프레임마다 정보가 달라 먼저 묻는다.
 */
async function reportInfo(tab: ActiveTab): Promise<ReportMeta | null> {
  const url = tab.url || '';
  if (!Number.isInteger(tab.id) || !url) return null;
  const tabId = tab.id as number;
  const key = `reportMetadata_${tabId}`;
  let cached: ReportMeta | null = null;
  try {
    const items = await browser.storage.session.get(key);
    const stored = items[key] as ReportMeta | undefined;
    if (stored && stored.url && (sameUrl(stored.url, url) || sameOrigin(stored.url, url))) cached = stored;
  } catch {
    // session을 못 읽으면 페이지에 묻는다.
  }
  const ask = async (): Promise<ReportMeta | null> => {
    try {
      const response = (await browser.tabs.sendMessage(tabId, {
        type: REPORT_MESSAGES.GET_REPORT_TITLE,
      })) as ReportMeta;
      return isUsableReportMeta(response) ? response : null;
    } catch {
      return null;
    }
  };
  const eminwon = /(^|\.)e-minwon\.go\.kr$/i.test(safeHost(url));
  if (eminwon) return (await ask()) ?? (isUsableReportMeta(cached) ? cached : null);
  if (isUsableReportMeta(cached)) return cached;
  return ask();
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// 확장 자체가 onDeterminingFilename을 구독하면 downloads.download에 넘긴 이름이
// 사라지고 blob 식별자.txt로 저장될 수 있다. 링크의 download 속성으로 원래 이름을 지정한다.
async function saveTextFile(filename: string, text: string): Promise<boolean> {
  if (!text) return false;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    return true;
  } catch {
    return false;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

export const browserPopupApi: PopupApi = {
  async activeTab() {
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      return { id: tab?.id, url: tab?.url, openerTabId: tab?.openerTabId };
    } catch {
      return {};
    }
  },
  paperInfo,
  saveEdits,
  llmStatus,
  requestPermission: browserAiApi.requestPermission,
  unlockVault: async (password) => (await browserAiApi.unlock(password)).ok,
  estimateBib,
  saveEstimate,
  learnState,
  learnSite,
  saveLearned,
  reportInfo,
  copyText,
  saveTextFile,
  saveViewerPdf,
  openOptions() {
    void browser.runtime.openOptionsPage();
  },
  async autoFixAlert() {
    const local = await browser.storage.local.get([AUTO_FIX_STORAGE_KEY, AUTO_FIX_LOG_KEY]);
    const enabled = parseAutoFixSettings(local[AUTO_FIX_STORAGE_KEY]).enabled;
    if (!enabled) return null;
    const folder = await createFolderStore().load();
    return autoFixAlert({
      enabled,
      hasFolder: Boolean(folder),
      access: folder ? await folderAccess(folder.handle) : 'error',
      log: parseAutoFixLog(local[AUTO_FIX_LOG_KEY]),
    });
  },
  openSites() {
    void browser.tabs.create({ url: browser.runtime.getURL('/options.html#sites') });
  },
  openLibrary() {
    void browser.tabs.create({ url: browser.runtime.getURL('/options.html#library') });
  },
};
