// 팝업이 쓰는 브라우저 기능 (PLAN.md 9.5, 3.10). 화면 컴포넌트는 이 인터페이스만 알고, 테스트는 가짜를 넘긴다.
import { browser } from 'wxt/browser';
import { fieldSources, type DisplaySource, type EditablePaperField, type UserEdits } from '../../core/match/user-edits';
import { PAPER_MESSAGES, REPORT_MESSAGES } from '../../core/messaging/messages';
import { injectContentScript, ONE_SHOT_RETRIES, ONE_SHOT_RETRY_MS, type ScriptingApi } from '../../core/ui/one-shot';
import { sameUrl } from '../../core/sites/site-policy';
import { isUsableReportMeta, type PaperMeta, type ReportMeta } from './format';

export interface ActiveTab {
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
}

/** 고친 값을 보낼 논문 */
export interface EditTarget {
  paperKey?: string;
  pageUrl: string;
  doi?: string;
  title?: string;
}

export interface PopupApi {
  activeTab(): Promise<ActiveTab>;
  paperInfo(tab: ActiveTab): Promise<PaperInfo>;
  saveEdits(target: EditTarget, edits: UserEdits): Promise<boolean>;
  reportInfo(tab: ActiveTab): Promise<ReportMeta | null>;
  copyText(text: string): Promise<boolean>;
  saveTextFile(filename: string, text: string): Promise<boolean>;
  openOptions(): void;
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

async function paperInfo(tab: ActiveTab): Promise<PaperInfo> {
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
    const stored = (await browser.runtime.sendMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId })) as {
      success?: boolean;
      original?: PaperMeta;
      metadata?: PaperMeta;
      edits?: UserEdits;
      sources?: PaperInfo['sources'];
      pageUrl?: string;
      paperKey?: string;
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
  return {
    original: page.metadata,
    edits: {},
    sources: fieldSources(page.metadata, {}),
    pageUrl: String(page.metadata.pageUrl || url),
    academic: true,
  };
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

/**
 * 글자 파일을 내려받는다. downloads API를 써서 팝업이 먼저 닫혀도 저장이 끝난다.
 * (서비스 워커에는 URL.createObjectURL이 없어 팝업에서 만든다.)
 */
async function saveTextFile(filename: string, text: string): Promise<boolean> {
  if (!text) return false;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  try {
    await browser.downloads.download({ url, filename, conflictAction: 'uniquify' });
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
      return { id: tab?.id, url: tab?.url };
    } catch {
      return {};
    }
  },
  paperInfo,
  saveEdits,
  reportInfo,
  copyText,
  saveTextFile,
  openOptions() {
    void browser.runtime.openOptionsPage();
  },
};
