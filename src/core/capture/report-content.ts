// 보고서 페이지의 콘텐츠 스크립트 런타임: 켜짐 확인, 보고서 정보 모으기·전송, 다운로드 클릭 가로채기,
// e-minwon 순차 다운로드 진행, 팝업 제목 응답 (PLAN.md 8.1).
// 원본: legacy-archreport/src/content.js → src/legacy/report/content-core.ts(1단계) → 여기(2.18, 타입을 붙여 옮김).
// 일괄 다운로드 대상 찾기는 core/capture/report-capture, 순차 다운로드의 DOM 조작은 core/sites/modules/eminwon-queue에 있다.
// 리스너 등록 순서는 그대로 둔다(window 캡처가 document보다 먼저, B2). @ts-nocheck인 legacy 모듈은 쓰는 함수의 모양을 적어 쓴다.
import { findBulkDownloadTargets } from './report-capture';
import {
  activateElement,
  checkedFileIndexes,
  createEminwonQueueDom,
  createPlanFailure,
  createPlanSuccess,
  EMINWON_CONTROL_SELECTOR,
  restoreCheckboxes,
  setCheckboxChecked,
  uniqueDocuments,
} from '../sites/modules/eminwon-queue';
import { capText, PAGE_TEXT_MAX_CHARS } from '../config/limits';
import { findPdfName, isFilenameForbidden } from '../text/pdf-name';
import * as constants from '../../legacy/report/constants';
import * as legacyExtractors from '../../legacy/report/page-extractors';
import {
  deriveAttachmentTitle as legacyDeriveAttachmentTitle,
  mergeSettings as legacyMergeSettings,
  withDerivedContext as legacyWithDerivedContext,
} from '../../legacy/report/filename';
import type { ChromeApi } from '../browser/chrome-api';

// 전역 chrome(테스트에서는 가짜 객체)을 부를 때 읽는다. 타입만 붙인다(2.18).
declare const chrome: ChromeApi;

/** 이 파일이 다루는 보고서 정보(컨텍스트) */
interface ReportPageContext {
  source?: string;
  pageUrl?: string;
  reportTitle?: string;
  fileTitle?: string;
  originalFilename?: string;
  downloadUrl?: string;
  sequenceNumber?: string;
  capturedAt?: number;
  [key: string]: unknown;
}

/** 다운로드 컨트롤에서 읽은 값(page-extractors.parseDownloadControl) */
interface ControlData {
  sourceKind?: string;
  downloadUrl?: string;
  fileIdx?: string;
  menuIdx?: string;
  originalFilename?: string;
  fileTitle?: string;
  sequenceNumber?: string;
  agency?: string;
  [key: string]: unknown;
}

/** 표에서 읽은 사실(page-extractors.extractTableFactsFromDocument) */
interface TableFacts {
  reportTitle?: string;
  year?: string;
  agency?: string;
  permitNumber?: string;
  siteName?: string;
  province?: string;
  district?: string;
  submittedDate?: string;
  [key: string]: unknown;
}

/** legacy/report/page-extractors.ts(@ts-nocheck)에서 쓰는 함수의 모양 */
interface ReportExtractorsApi {
  chooseEminwonDownloadTargetIndexes(...args: unknown[]): number[];
  classifyEminwonDownloadControl(control: unknown): string;
  controlSearchText(control: unknown): string;
  deriveReportTitleFromUploadedFiles(files: unknown): string;
  extractAgencyFromText(text: unknown): string;
  extractEminwonContextsFromDocument(doc: unknown): ReportPageContext[];
  extractReportTitleFromDocument(doc: unknown): string;
  extractTableFactsFromDocument(doc: unknown): TableFacts;
  extractYearFromText(text: unknown): string;
  inferSequenceNumberForDownload(controlData: unknown, siblings: unknown): string;
  isDownloadControl(control: unknown): boolean;
  normalizeSpaces(value: unknown): string;
  parseDownloadControl(control: unknown): ControlData | null;
}
/** legacy/report/filename.ts(@ts-nocheck)에서 쓰는 함수의 모양 */
interface ReportFilenameApi {
  deriveAttachmentTitle(reportTitle: unknown, fileTitle?: unknown, originalFilename?: unknown): string;
  mergeSettings(stored?: unknown): { enabled?: boolean };
  withDerivedContext(context: unknown): ReportPageContext;
}
const extractors = legacyExtractors as unknown as ReportExtractorsApi;

/** e-minwon 순차 다운로드 계획 */
interface EminwonPlan {
  ok: true;
  contexts: ReportPageContext[];
  checkboxes: HTMLInputElement[];
  downloadButton: Element;
  targetIndexes: number[];
  triggerKind: string;
  queueBatchId?: string;
}
type EminwonPlanResult = EminwonPlan | import('../sites/modules/eminwon-queue').PlanFailure;
interface QueueWaiter {
  queueBatchId: unknown;
  queueOrder: unknown;
  timeoutId: number;
  done: (result: Record<string, unknown>) => void;
}
// 이름으로 가져와 쓰는 함수만 번들에 남게 한다(모듈 객체를 통째로 넘기면 3.4의 새 엔진까지 콘텐츠 스크립트에 들어간다).
const filename: ReportFilenameApi = {
  deriveAttachmentTitle: legacyDeriveAttachmentTitle as unknown as ReportFilenameApi['deriveAttachmentTitle'],
  mergeSettings: legacyMergeSettings as unknown as ReportFilenameApi['mergeSettings'],
  withDerivedContext: legacyWithDerivedContext as unknown as ReportFilenameApi['withDerivedContext'],
};

export function startReportContent() {
  const MESSAGE_TYPE = constants && constants.MESSAGES.DOWNLOAD_CONTEXT;
  const PAGE_READY_TYPE = constants && constants.MESSAGES.PAGE_READY;
  const START_EMINWON_QUEUE_TYPE = constants && constants.MESSAGES.START_EMINWON_QUEUE;
  const EMINWON_CONTEXT_REQUEST_TYPE = constants && constants.MESSAGES.EMINWON_CONTEXT_REQUEST;
  const EMINWON_GET_CONTEXTS_TYPE = constants && constants.MESSAGES.EMINWON_GET_CONTEXTS;
  const EMINWON_QUEUE_DOWNLOAD_STARTED_TYPE = constants && constants.MESSAGES.EMINWON_QUEUE_DOWNLOAD_STARTED;
  const REPORT_METADATA_EXTRACTED_TYPE = constants && constants.MESSAGES.REPORT_METADATA_EXTRACTED;
  const GET_REPORT_TITLE_TYPE = constants && constants.MESSAGES.GET_REPORT_TITLE;
  const STORAGE_KEY = constants && constants.SETTINGS_STORAGE_KEY;
  const EMINWON_QUEUE_ACK_TIMEOUT_MS = constants && constants.TIMING.EMINWON_QUEUE_ACK_TIMEOUT_MS;
  const EMINWON_QUEUE_AFTER_ACK_DELAY_MS = constants && constants.TIMING.EMINWON_QUEUE_AFTER_ACK_DELAY_MS;
  const EMINWON_QUEUE_CLICK_DELAY_MS = constants && constants.TIMING.EMINWON_QUEUE_CLICK_DELAY_MS;
  const PAGE_INIT_RETRY_DELAYS_MS = constants && constants.TIMING.PAGE_INIT_RETRY_DELAYS_MS;
  const EMINWON_CHILD_INTERCEPT_MARK = '__archReportEminwonChildInterceptInstalled';
  const DEBUG_PREFIX = '[archreport]';
  let eminwonDownloadQueueRunning = false;
  let eminwonQueueClickInProgress = false;
  let eminwonQueueWaiter: QueueWaiter | null = null;
  let bridgedEminwonContexts: ReportPageContext[] = [];
  let extensionEnabled = true;
  let lastCapturedControl: Element | null = null;
  let lastCapturedAt = 0;
  const INTENT_DEBOUNCE_MS = 250;

  if (!constants || !extractors || !filename) {
    return;
  }

  // e-minwon 순차 다운로드의 DOM 조작(core/sites/modules/eminwon-queue)
  const { getClosestText, isFileCheckbox, getEminwonFileCheckboxes, getEminwonRegularDownloadButton } =
    createEminwonQueueDom({
      normalizeSpaces: (value) => extractors.normalizeSpaces(value),
      controlSearchText: (control) => extractors.controlSearchText(control),
      classifyEminwonDownloadControl: (control) => extractors.classifyEminwonDownloadControl(control),
    });

  function debugWarn(message: string, detail?: unknown) {
    if (typeof console === 'undefined' || !console.warn) {
      return;
    }
    let suffix = '';
    if (detail) {
      try {
        suffix = `: ${JSON.stringify(detail)}`;
      } catch (_error) {
        suffix = `: ${String(detail)}`;
      }
    }
    console.warn(`${DEBUG_PREFIX} ${message}${suffix}`);
  }

  function hasChromeApi(path: string[]): boolean {
    let current: unknown = typeof chrome !== 'undefined' ? chrome : null;
    for (const key of path) {
      current = current && (current as Record<string, unknown>)[key];
    }
    return Boolean(current);
  }

  function applyStoredSettings(stored: unknown) {
    extensionEnabled = filename.mergeSettings(stored).enabled !== false;
  }

  function loadExtensionSettings(callback?: () => void) {
    const done = typeof callback === 'function' ? callback : () => {};
    if (!hasChromeApi(['storage', 'sync', 'get'])) {
      done();
      return;
    }
    chrome.storage.sync.get(STORAGE_KEY, (result) => {
      applyStoredSettings(result && result[STORAGE_KEY]);
      done();
    });
  }

  function observeExtensionSettings() {
    if (!hasChromeApi(['storage', 'onChanged', 'addListener'])) {
      return;
    }
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync' || !changes[STORAGE_KEY]) {
        return;
      }
      const wasEnabled = extensionEnabled;
      applyStoredSettings(changes[STORAGE_KEY].newValue);
      if (!wasEnabled && extensionEnabled) {
        window.setTimeout(runPageInitialization, 0);
      }
    });
  }

  function sourceName() {
    const host = location.hostname;
    if (host.includes(constants.HOSTS.NRICH)) {
      return constants.SOURCES.NRICH;
    }
    if (host.includes(constants.HOSTS.EMINWON)) {
      return constants.SOURCES.EMINWON;
    }
    if (host.includes(constants.HOSTS.CIHC)) {
      return constants.SOURCES.CIHC;
    }
    if (host.includes(constants.HOSTS.IHA)) {
      return constants.SOURCES.IHA;
    }
    if (
      host === constants.HOSTS.HERITAGE_IP ||
      host.includes(constants.HOSTS.HERITAGE) ||
      host.includes(constants.HOSTS.KHS)
    ) {
      return constants.SOURCES.HERITAGE;
    }
    return constants.SOURCES.UNKNOWN;
  }

  function hasRaonUploadControls(doc?: Document | null): boolean {
    const root = doc || document;
    return Boolean(
      root.getElementById('button_download') ||
      root.getElementById('button_download_all') ||
      root.querySelector("input[id^='chk_file_']") ||
      root.querySelector("iframe[id^='raonkuploader_frame_']"),
    );
  }

  function isEminwonContextFrame() {
    return (
      sourceName() === constants.SOURCES.EMINWON || bridgedEminwonContexts.length > 0 || hasRaonUploadControls(document)
    );
  }

  function clonePlain<T>(value: T): T | null {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_error) {
      return null;
    }
  }

  function normalizeEminwonContext(context: unknown): ReportPageContext | null {
    if (!context || typeof context !== 'object') {
      return null;
    }
    return filename.withDerivedContext(
      Object.assign({}, context, {
        source: constants.SOURCES.EMINWON,
        pageUrl: (context as ReportPageContext).pageUrl || location.href,
        capturedAt: Date.now(),
      }),
    );
  }

  function storeBridgedEminwonContexts(contexts: unknown): boolean {
    if (!Array.isArray(contexts) || contexts.length === 0) {
      return false;
    }
    const normalized = contexts.map(normalizeEminwonContext).filter(Boolean) as ReportPageContext[];
    if (normalized.length === 0) {
      return false;
    }
    bridgedEminwonContexts = normalized;
    reportPageReady();
    return true;
  }

  function pageText() {
    return document.body ? document.body.innerText : '';
  }

  function buildContext(control: Element): ReportPageContext | null {
    const controlData = extractors.parseDownloadControl(control);
    if (!controlData) {
      return null;
    }

    const tableFacts = extractors.extractTableFactsFromDocument(document);
    const visibleText = pageText();

    const reportTitle =
      tableFacts.reportTitle ||
      extractors.extractReportTitleFromDocument(document) ||
      // B16: deriveAttachmentTitle은 page-extractors가 아니라 filename에 있다(원본은 TypeError로 멈췄다).
      filename.deriveAttachmentTitle('', controlData.fileTitle || controlData.originalFilename) ||
      '';
    const year = tableFacts.year || extractors.extractYearFromText(visibleText);
    const agency = tableFacts.agency || extractors.extractAgencyFromText(visibleText) || controlData.agency || '';
    const fileTitle = extractors.normalizeSpaces(controlData.fileTitle || controlData.originalFilename || '');

    const siblingControlData = Array.from(document.querySelectorAll('a, button, input'))
      .filter((el) => extractors.isDownloadControl(el))
      .map((el) => extractors.parseDownloadControl(el))
      .filter(Boolean);
    const sequenceNumber = extractors.inferSequenceNumberForDownload(controlData, siblingControlData);

    return filename.withDerivedContext({
      source: sourceName(),
      sourceKind: controlData.sourceKind,
      pageUrl: location.href,
      reportTitle,
      year,
      agency,
      permitNumber: tableFacts.permitNumber || '',
      siteName: tableFacts.siteName || '',
      province: tableFacts.province || '',
      district: tableFacts.district || '',
      submittedDate: tableFacts.submittedDate || '',
      downloadUrl: controlData.downloadUrl || '',
      originalFilename: controlData.originalFilename || fileTitle,
      fileTitle,
      fileIdx: controlData.fileIdx || '',
      sequenceNumber,
      capturedAt: Date.now(),
    });
  }

  function buildEminwonContexts(): ReportPageContext[] {
    let detailContexts = extractors.extractEminwonContextsFromDocument(document);
    if ((!detailContexts || detailContexts.length === 0) && bridgedEminwonContexts.length > 0) {
      detailContexts = bridgedEminwonContexts;
    }
    if (!detailContexts || detailContexts.length === 0) {
      detailContexts = buildEminwonContextsFromVisibleRows();
    }
    if (!detailContexts || detailContexts.length === 0) {
      return [];
    }

    return detailContexts.map(normalizeEminwonContext).filter(Boolean) as ReportPageContext[];
  }

  function extractPdfFilenameFromText(text: unknown): string {
    const normalized = extractors.normalizeSpaces(capText(text, PAGE_TEXT_MAX_CHARS));
    return extractors.normalizeSpaces(findPdfName(normalized, isFilenameForbidden));
  }

  function buildEminwonContextsFromVisibleRows(): ReportPageContext[] {
    const facts = extractors.extractTableFactsFromDocument(document);
    const checkboxes = Array.from(document.querySelectorAll<HTMLInputElement>("input[type='checkbox']")).filter(
      isFileCheckbox,
    );
    const files: Array<{ fileTitle: string }> = [];

    checkboxes.forEach((checkbox) => {
      const fileTitle = extractPdfFilenameFromText(getClosestText(checkbox));
      if (fileTitle && !files.some((file) => file.fileTitle === fileTitle)) {
        files.push({ fileTitle });
      }
    });

    if (files.length === 0) {
      return [];
    }

    const reportTitle = facts.reportTitle || extractors.deriveReportTitleFromUploadedFiles(files);
    if (!reportTitle) {
      return [];
    }

    return files.map((file, index) =>
      Object.assign({}, facts, {
        reportTitle,
        sourceKind: constants.SOURCES.EMINWON,
        fileTitle: file.fileTitle,
        originalFilename: file.fileTitle,
        attachmentTitle: '',
        sequenceNumber: files.length > 1 ? String(index + 1) : '',
      }),
    );
  }

  function sendContext(context: ReportPageContext | null | undefined) {
    if (!extensionEnabled || !context || !chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }
    chrome.runtime.sendMessage(
      {
        type: MESSAGE_TYPE,
        context,
      },
      function ignoreResponse() {
        void chrome.runtime.lastError;
      },
    );
  }

  function reportPageReady() {
    if (!extensionEnabled || !chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }
    chrome.runtime.sendMessage(
      {
        type: PAGE_READY_TYPE,
        source: isEminwonContextFrame() ? constants.SOURCES.EMINWON : sourceName(),
        pageUrl: (bridgedEminwonContexts[0] && bridgedEminwonContexts[0].pageUrl) || location.href,
      },
      function ignoreResponse() {
        void chrome.runtime.lastError;
      },
    );
  }

  function childFrames(): HTMLIFrameElement[] {
    return Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe, frame')).filter(
      (frame) => frame && frame.contentWindow,
    );
  }

  function accessibleChildDocuments(): Document[] {
    return childFrames()
      .map((frame) => {
        try {
          return frame.contentDocument || (frame.contentWindow as Window).document;
        } catch (_error) {
          return null;
        }
      })
      .filter((doc) => doc && doc !== document) as Document[];
  }

  // 2.6(PLAN.md S4): 프레임 간 postMessage를 없앴다. 자식 프레임은 백그라운드에 요청하고, 백그라운드가 같은 탭의
  // e-minwon 프레임에 물어 컨텍스트를 돌려준다. 부모가 자식에게 밀어 주던 방송은 이 요청(초기화 재시도마다)으로 대신한다.
  function requestEminwonContextsFromParent() {
    if (!extensionEnabled || sourceName() === constants.SOURCES.EMINWON || !window.parent || window.parent === window) {
      return;
    }
    if (!chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }
    chrome.runtime.sendMessage({ type: EMINWON_CONTEXT_REQUEST_TYPE }, (response) => {
      void chrome.runtime.lastError;
      if (extensionEnabled && response) {
        storeBridgedEminwonContexts((response as { contexts?: unknown }).contexts);
      }
    });
  }

  function eminwonControlDocuments(control: Element | null | undefined): Document[] {
    const docs = [];
    if (control && control.ownerDocument) {
      docs.push(control.ownerDocument);
    }
    docs.push(document);
    accessibleChildDocuments().forEach((doc) => docs.push(doc));
    return uniqueDocuments(docs);
  }

  function buildEminwonDownloadPlanInDocument(
    rootDoc: Document,
    control: Element | null | undefined,
    forcedTriggerKind: string | null | undefined,
    contexts: ReportPageContext[],
  ): EminwonPlanResult {
    const triggerKind = forcedTriggerKind || extractors.classifyEminwonDownloadControl(control);
    if (!triggerKind) {
      return createPlanFailure('not-download-control');
    }

    const checkboxes = getEminwonFileCheckboxes(contexts, rootDoc);
    if (checkboxes.length === 0) {
      return createPlanFailure('no-file-checkboxes', {
        contextCount: contexts.length,
      });
    }

    const fileCount = Math.min(contexts.length, checkboxes.length);
    if (fileCount === 0) {
      return createPlanFailure('no-mapped-files', {
        contextCount: contexts.length,
        checkboxCount: checkboxes.length,
      });
    }

    const targetIndexes = extractors.chooseEminwonDownloadTargetIndexes(
      fileCount,
      checkedFileIndexes(checkboxes),
      triggerKind,
    );
    const downloadButton = getEminwonRegularDownloadButton(control, rootDoc);

    if (!downloadButton) {
      return createPlanFailure('download-button-not-found', {
        triggerKind,
        contextCount: contexts.length,
        checkboxCount: checkboxes.length,
      });
    }

    return createPlanSuccess({
      contexts: contexts.slice(0, fileCount),
      checkboxes: checkboxes.slice(0, fileCount),
      downloadButton,
      targetIndexes,
      triggerKind,
    });
  }

  function buildEminwonDownloadPlan(
    control: Element | null | undefined,
    forcedTriggerKind?: string | null,
  ): EminwonPlanResult {
    const triggerKind = forcedTriggerKind || extractors.classifyEminwonDownloadControl(control);
    if (!triggerKind) {
      return createPlanFailure('not-download-control');
    }

    const contexts = buildEminwonContexts();
    if (contexts.length === 0) {
      return createPlanFailure('no-eminwon-contexts');
    }

    let lastFailure = null;
    for (const rootDoc of eminwonControlDocuments(control)) {
      const plan = buildEminwonDownloadPlanInDocument(rootDoc, control, triggerKind, contexts);
      if (plan.ok) {
        return plan;
      }
      lastFailure = plan;
    }

    return lastFailure || createPlanFailure('no-control-document');
  }

  function sendSingleEminwonContextForNativeDownload(control: Element | null | undefined) {
    if (!extensionEnabled || eminwonDownloadQueueRunning) {
      return;
    }

    const triggerKind = extractors.classifyEminwonDownloadControl(control);
    if (!triggerKind) {
      return;
    }

    const contexts = buildEminwonContexts();
    const checkboxes = getEminwonFileCheckboxes(contexts, (control && control.ownerDocument) || document);
    const fileCount = Math.min(contexts.length, checkboxes.length);
    if (fileCount === 0) {
      return;
    }

    let targetIndex = -1;
    if (triggerKind === 'all' && fileCount === 1) {
      targetIndex = 0;
    } else if (triggerKind === 'download') {
      const selected = checkedFileIndexes(checkboxes).filter((index) => index < fileCount);
      if (selected.length === 1) {
        targetIndex = selected[0] as number;
      }
    }

    if (targetIndex >= 0 && contexts[targetIndex]) {
      sendContext(contexts[targetIndex]);
    }
  }

  function eminwonMetadataFromContext(context: ReportPageContext | null | undefined) {
    if (!context || !context.reportTitle) {
      return null;
    }
    return {
      reportTitle: context.reportTitle,
      year: context.year || '',
      agency: context.agency || '',
      permitNumber: context.permitNumber || '',
      siteName: context.siteName || '',
      province: context.province || '',
      district: context.district || '',
      submittedDate: context.submittedDate || '',
      isTableExtract: true,
      url: location.href,
    };
  }

  function contextForQueueDownload(plan: EminwonPlan, targetIndex: number, position: number): ReportPageContext {
    const context = Object.assign({}, plan.contexts[targetIndex]);
    if (plan.targetIndexes.length > 1) {
      context.sequenceNumber = String(position + 1);
    }
    context.queueBatchId = plan.queueBatchId;
    context.queueOrder = String(position + 1);
    context.queueTargetIndex = String(targetIndex);
    context.capturedAt = Date.now();
    return context;
  }

  function stopDownloadEvent(event: Event) {
    event.preventDefault();
    if (event.stopImmediatePropagation) {
      event.stopImmediatePropagation();
    } else {
      event.stopPropagation();
    }
  }

  function clickEminwonDownloadButton(button: Element) {
    eminwonQueueClickInProgress = true;
    try {
      activateElement(button);
    } finally {
      eminwonQueueClickInProgress = false;
    }
  }

  function settleEminwonQueueWaiter(result?: Record<string, unknown>): boolean {
    if (!eminwonQueueWaiter) {
      return false;
    }
    const waiter = eminwonQueueWaiter;
    eminwonQueueWaiter = null;
    window.clearTimeout(waiter.timeoutId);
    waiter.done(result || {});
    return true;
  }

  function clearEminwonQueueWaiter() {
    if (!eminwonQueueWaiter) {
      return;
    }
    window.clearTimeout(eminwonQueueWaiter.timeoutId);
    eminwonQueueWaiter = null;
  }

  function matchesEminwonQueueWaiter(message: Record<string, unknown> | null | undefined): boolean {
    if (!eminwonQueueWaiter || !message) {
      return false;
    }
    return (
      message.queueBatchId === eminwonQueueWaiter.queueBatchId &&
      String(message.queueOrder || '') === String(eminwonQueueWaiter.queueOrder || '')
    );
  }

  function waitForEminwonQueueDownloadStart(
    context: ReportPageContext,
    done: (result: Record<string, unknown>) => void,
  ) {
    clearEminwonQueueWaiter();
    const timeoutId = window.setTimeout(() => {
      settleEminwonQueueWaiter({
        started: false,
        reason: 'download-start-timeout',
      });
    }, EMINWON_QUEUE_ACK_TIMEOUT_MS);

    eminwonQueueWaiter = {
      queueBatchId: context.queueBatchId,
      queueOrder: context.queueOrder,
      timeoutId,
      done,
    };
  }

  function runEminwonDownloadQueue(plan: EminwonPlan, options?: { immediateFirstClick?: boolean }) {
    const opts = options || {};
    plan.queueBatchId = plan.queueBatchId || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    eminwonDownloadQueueRunning = true;
    const originalStates = plan.checkboxes.map((checkbox) => checkbox.checked);
    let position = 0;

    const runNext = () => {
      if (position >= plan.targetIndexes.length) {
        restoreCheckboxes(plan.checkboxes, originalStates);
        eminwonDownloadQueueRunning = false;
        clearEminwonQueueWaiter();
        return;
      }

      const targetIndex = plan.targetIndexes[position] as number;
      plan.checkboxes.forEach((checkbox, index) => {
        setCheckboxChecked(checkbox, index === targetIndex);
      });
      const context = contextForQueueDownload(plan, targetIndex, position);
      sendContext(context);

      waitForEminwonQueueDownloadStart(context, () => {
        position += 1;
        window.setTimeout(runNext, EMINWON_QUEUE_AFTER_ACK_DELAY_MS);
      });

      if (position === 0 && opts.immediateFirstClick) {
        clickEminwonDownloadButton(plan.downloadButton);
      } else {
        window.setTimeout(() => {
          clickEminwonDownloadButton(plan.downloadButton);
        }, EMINWON_QUEUE_CLICK_DELAY_MS);
      }
    };

    runNext();
  }

  function handleEminwonDownloadIntercept(event: Event): boolean {
    if (!extensionEnabled) {
      return false;
    }

    const control =
      (event.target as Element | null) && (event.target as Element).closest
        ? (event.target as Element).closest(EMINWON_CONTROL_SELECTOR)
        : null;

    if (eminwonDownloadQueueRunning) {
      if (eminwonQueueClickInProgress) {
        return false;
      }
      if (extractors.classifyEminwonDownloadControl(control)) {
        stopDownloadEvent(event);
        return true;
      }
      return false;
    }

    const triggerKind = extractors.classifyEminwonDownloadControl(control);
    const plan = buildEminwonDownloadPlan(control);

    const failure = plan as Partial<import('../sites/modules/eminwon-queue').PlanFailure> & Partial<EminwonPlan>;
    if (!plan.ok || plan.targetIndexes.length <= 1) {
      if (triggerKind === 'all') {
        debugWarn('e-minwon ZIP trigger observed without local queue plan', {
          reason: failure.reason || 'single-target',
          detail: failure.detail || {
            targetCount: failure.targetIndexes && failure.targetIndexes.length,
          },
          localContextCount: buildEminwonContexts().length,
          href: location.href,
        });
      }
      return false;
    }

    stopDownloadEvent(event);
    runEminwonDownloadQueue(plan, { immediateFirstClick: true });
    return true;
  }

  function startEminwonQueueFromCurrentPage() {
    if (!extensionEnabled) {
      return {
        started: false,
        reason: 'extension-disabled',
      };
    }

    if (eminwonDownloadQueueRunning) {
      return {
        started: false,
        reason: 'queue-already-running',
      };
    }

    const plan = buildEminwonDownloadPlan(null, 'all');
    if (!plan.ok) {
      return {
        started: false,
        reason: plan.reason,
        detail: plan.detail,
      };
    }
    if (plan.targetIndexes.length <= 1) {
      return {
        started: false,
        reason: 'single-target',
        detail: {
          targetCount: plan.targetIndexes.length,
        },
      };
    }

    runEminwonDownloadQueue(plan);
    return {
      started: true,
      targetCount: plan.targetIndexes.length,
    };
  }

  function captureDownloadIntent(event: Event) {
    if (!extensionEnabled) {
      return;
    }

    const control =
      (event.target as Element | null) && (event.target as Element).closest
        ? (event.target as Element).closest('a, button, input, [onclick], [data-url], [data-filename]')
        : null;

    const now = Date.now();
    if (control && control === lastCapturedControl && now - lastCapturedAt < INTENT_DEBOUNCE_MS) {
      return;
    }
    lastCapturedControl = control;
    lastCapturedAt = now;

    if (isEminwonContextFrame()) {
      sendSingleEminwonContextForNativeDownload(control);
      return;
    }

    if (!extractors.isDownloadControl(control)) {
      return;
    }

    const context = buildContext(control as Element);
    sendContext(context);
  }

  // B2(PLAN.md 8절): 원래는 pointerdown·mousedown·click(그리고 Enter keydown) 모두에서 우회를 돌려, 한 번 누르면
  // 각 행의 다운로드가 여러 번 눌렸다. 이제 행 클릭은 click에서만 예약하고(키보드로 누르면 브라우저가 click을 만든다),
  // 같은 버튼을 짧은 시간에 다시 누른 것은 무시한다. pointerdown·mousedown은 원래처럼 사이트의 ZIP 시작만 막는다.
  // keydown은 막지 않는다(막으면 브라우저가 click을 만들지 않는다).
  const ZIP_INTERCEPT_DEBOUNCE_MS = 1000;
  let lastZipIntercept: { control: Element | null; at: number } = { control: null, at: 0 };

  function handleZipDownloadIntercept(event: Event) {
    const suppressOnly = event && (event.type === 'pointerdown' || event.type === 'mousedown');
    if (!extensionEnabled || !event || (event.type !== 'click' && !suppressOnly)) {
      return;
    }

    const control =
      (event.target as Element | null) && (event.target as Element).closest
        ? (event.target as Element).closest(EMINWON_CONTROL_SELECTOR)
        : null;

    if (!control) {
      return;
    }

    // 일괄 다운로드 버튼인지, 대신 누를 행의 다운로드 버튼이 무엇인지(core/capture/report-capture)
    const targetButtons = findBulkDownloadTargets(control, document, {
      normalizeSpaces: (value) => extractors.normalizeSpaces(value),
      isDownloadControl: (element) => extractors.isDownloadControl(element),
    });
    if (!targetButtons) {
      return;
    }

    if (targetButtons.length === 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (suppressOnly) {
      return;
    }

    const now = Date.now();
    if (lastZipIntercept.control === control && now - lastZipIntercept.at < ZIP_INTERCEPT_DEBOUNCE_MS) {
      return;
    }
    lastZipIntercept = { control, at: now };

    let delay = 0;
    targetButtons.forEach((btn) => {
      window.setTimeout(() => {
        (btn as HTMLElement).click();
      }, delay);
      delay += 300;
    });
  }

  function handleDownloadIntercept(event: Event) {
    if (!extensionEnabled) {
      return;
    }

    if (isEminwonContextFrame()) {
      if (event.type === 'pointerdown' || event.type === 'mousedown') {
        return;
      }
      handleEminwonDownloadIntercept(event);
      return;
    }
    handleZipDownloadIntercept(event);
  }

  function installEminwonChildFrameInterceptors() {
    if (!extensionEnabled || sourceName() !== constants.SOURCES.EMINWON) {
      return 0;
    }

    let installed = 0;
    accessibleChildDocuments().forEach((doc) => {
      const view = doc.defaultView;
      const marked = doc as Document & Record<string, unknown>;
      if (!view || !hasRaonUploadControls(doc) || marked[EMINWON_CHILD_INTERCEPT_MARK]) {
        return;
      }
      marked[EMINWON_CHILD_INTERCEPT_MARK] = true;

      doc.addEventListener('pointerdown', handleDownloadIntercept, true);
      doc.addEventListener('mousedown', handleDownloadIntercept, true);
      doc.addEventListener('click', handleDownloadIntercept, true);
      doc.addEventListener('click', captureDownloadIntent, true);
      doc.addEventListener('pointerdown', captureDownloadIntent, true);
      doc.addEventListener(
        'keydown',
        function interceptChildKeyboardDownload(event) {
          if (event.key !== 'Enter' && event.key !== ' ') {
            return;
          }
          handleDownloadIntercept(event);
          captureDownloadIntent(event);
        },
        true,
      );
      installed += 1;
    });
    return installed;
  }

  window.addEventListener('pointerdown', handleDownloadIntercept, true);
  window.addEventListener('mousedown', handleDownloadIntercept, true);
  window.addEventListener('click', handleDownloadIntercept, true);
  window.addEventListener(
    'keydown',
    function interceptKeyboardDownload(event) {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }
      handleDownloadIntercept(event);
    },
    true,
  );
  document.addEventListener('click', handleDownloadIntercept, true);
  document.addEventListener('pointerdown', captureDownloadIntent, true);
  document.addEventListener('click', captureDownloadIntent, true);
  document.addEventListener(
    'keydown',
    function captureKeyboardIntent(event) {
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }
      captureDownloadIntent(event);
    },
    true,
  );

  function sendAllPageContexts() {
    if (!extensionEnabled) {
      return;
    }

    if (isEminwonContextFrame()) {
      const contexts = buildEminwonContexts();
      if (contexts.length === 1) {
        sendContext(contexts[0]);
      }
    } else {
      const allControls = Array.from(document.querySelectorAll('a, button, input')).filter((el) =>
        extractors.isDownloadControl(el),
      );
      allControls.forEach((control) => {
        const context = buildContext(control);
        if (context) {
          sendContext(context);
        }
      });
    }
  }

  // Listen for citation requests from the extension popup
  chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    const message = rawMessage as Record<string, unknown> | null | undefined;
    if (message && message.type === EMINWON_QUEUE_DOWNLOAD_STARTED_TYPE) {
      const matched = matchesEminwonQueueWaiter(message);
      if (matched) {
        settleEminwonQueueWaiter({
          started: true,
          downloadId: message.downloadId,
          filename: message.filename || '',
        });
      }
      sendResponse({
        received: matched,
      });
      return;
    }

    if (message && message.type === START_EMINWON_QUEUE_TYPE) {
      if (!extensionEnabled) {
        sendResponse({
          started: false,
          reason: 'extension-disabled',
        });
        return;
      }
      if (!isEminwonContextFrame()) {
        sendResponse({
          started: false,
          reason: 'not-eminwon-frame',
          detail: {
            href: location.href,
          },
        });
        return;
      }
      // 2.6: 자식 프레임에 다시 방송하지 않는다. 백그라운드가 기록된 e-minwon 프레임마다 직접 보낸다.
      sendResponse(startEminwonQueueFromCurrentPage());
      return;
    }

    if (message && message.type === EMINWON_GET_CONTEXTS_TYPE) {
      const contexts = extensionEnabled && isEminwonContextFrame() ? buildEminwonContexts() : [];
      sendResponse({ contexts: clonePlain(contexts) || [] });
      return;
    }

    // B6(PLAN.md 8절): 팝업은 탭의 모든 프레임에 묻고 먼저 온 답을 쓴다. 줄 정보가 없는 프레임이 빈 답을 먼저 보내
    // 인용문이 비는 일이 있었다. 줄 정보가 있을 때만 답한다. 아무도 답하지 않으면 팝업은 저장된 정보로 넘어간다.
    if (message && message.type === GET_REPORT_TITLE_TYPE) {
      if (isEminwonContextFrame()) {
        const metadata = eminwonMetadataFromContext(buildEminwonContexts()[0]);
        if (metadata && metadata.reportTitle) sendResponse(metadata);
        return;
      }
      const reportTitle = extractors.extractReportTitleFromDocument(document);
      if (reportTitle) sendResponse({ reportTitle });
    }
  });

  function extractAndReportMetadata() {
    if (!extensionEnabled || !chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }

    if (isEminwonContextFrame()) {
      const metadata = eminwonMetadataFromContext(buildEminwonContexts()[0]);
      if (metadata) {
        chrome.runtime.sendMessage(
          {
            type: REPORT_METADATA_EXTRACTED_TYPE,
            metadata,
          },
          () => {
            void chrome.runtime.lastError;
          },
        );
      }
      return;
    }

    const tableFacts = extractors.extractTableFactsFromDocument(document);
    const hasDownloadControl = Array.from(document.querySelectorAll('a, button, input')).some((el) =>
      extractors.isDownloadControl(el),
    );
    const visibleText = pageText();
    const reportTitle = tableFacts.reportTitle || extractors.extractReportTitleFromDocument(document);
    const isTableExtract = Boolean(tableFacts.reportTitle);
    if (!isTableExtract && !hasDownloadControl) {
      return;
    }
    if (reportTitle && reportTitle.length >= 4) {
      const year = tableFacts.year || extractors.extractYearFromText(visibleText);
      const agency = tableFacts.agency || extractors.extractAgencyFromText(visibleText);

      chrome.runtime.sendMessage(
        {
          type: REPORT_METADATA_EXTRACTED_TYPE,
          metadata: {
            reportTitle,
            year,
            agency,
            permitNumber: tableFacts.permitNumber || '',
            siteName: tableFacts.siteName || '',
            province: tableFacts.province || '',
            district: tableFacts.district || '',
            submittedDate: tableFacts.submittedDate || '',
            isTableExtract,
            url: location.href,
          },
        },
        () => {
          void chrome.runtime.lastError;
        },
      );
    }
  }

  function runPageInitialization() {
    if (!extensionEnabled) {
      return;
    }

    requestEminwonContextsFromParent();
    reportPageReady();
    extractAndReportMetadata();
    sendAllPageContexts();
    installEminwonChildFrameInterceptors();
  }

  observeExtensionSettings();
  loadExtensionSettings(() => {
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      runPageInitialization();
    } else {
      document.addEventListener('DOMContentLoaded', runPageInitialization);
    }
    PAGE_INIT_RETRY_DELAYS_MS.forEach((delay) => {
      window.setTimeout(runPageInitialization, delay);
    });
  });
}
