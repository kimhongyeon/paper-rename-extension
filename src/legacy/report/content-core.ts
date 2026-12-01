// @ts-nocheck -- 1단계 이식 코드. 2.18에서 나누며 타입을 붙인다(PLAN.md 8.1).
// 원본: legacy-archreport/src/content.js. 1단계 이식: 즉시 실행 함수를 내보내는 함수로 바꾸고 전역 모듈 참조를 import로 바꿨다.
// 본문은 그대로다. 리스너 등록 등 부수 효과는 이 함수를 부를 때 일어난다.
import { capText, PAGE_TEXT_MAX_CHARS } from '../../core/config/limits';
import { findPdfName, isFilenameForbidden } from '../../core/text/pdf-name';
import * as constants from './constants';
import * as extractors from './page-extractors';
import * as filename from './filename';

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
  const EMINWON_CONTROL_SELECTOR = 'a, button, input, [onclick]';
  const EMINWON_FILE_CHECKBOX_HEADER_PATTERN = /\uD30C\uC77C\s*\uC774\uB984/;
  const EMINWON_CHILD_INTERCEPT_MARK = '__archReportEminwonChildInterceptInstalled';
  const PDF_FILENAME_PATTERN = /\.pdf\b/i;
  const DEBUG_PREFIX = '[archreport]';
  let eminwonDownloadQueueRunning = false;
  let eminwonQueueClickInProgress = false;
  let eminwonQueueWaiter = null;
  let bridgedEminwonContexts = [];
  let extensionEnabled = true;
  let lastCapturedControl = null;
  let lastCapturedAt = 0;
  const INTENT_DEBOUNCE_MS = 250;

  if (!constants || !extractors || !filename) {
    return;
  }

  function debugWarn(message, detail) {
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

  function hasChromeApi(path) {
    let current = typeof chrome !== 'undefined' ? chrome : null;
    for (const key of path) {
      current = current && current[key];
    }
    return Boolean(current);
  }

  function applyStoredSettings(stored) {
    extensionEnabled = filename.mergeSettings(stored).enabled !== false;
  }

  function loadExtensionSettings(callback) {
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

  function hasRaonUploadControls(doc) {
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

  function clonePlain(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_error) {
      return null;
    }
  }

  function normalizeEminwonContext(context) {
    if (!context || typeof context !== 'object') {
      return null;
    }
    return filename.withDerivedContext(
      Object.assign({}, context, {
        source: constants.SOURCES.EMINWON,
        pageUrl: context.pageUrl || location.href,
        pageTitle: context.pageTitle || document.title,
        capturedAt: Date.now(),
      }),
    );
  }

  function storeBridgedEminwonContexts(contexts) {
    if (!Array.isArray(contexts) || contexts.length === 0) {
      return false;
    }
    const normalized = contexts.map(normalizeEminwonContext).filter(Boolean);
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

  function buildContext(control) {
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
      pageTitle: document.title,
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
      menuIdx: controlData.menuIdx || '',
      sequenceNumber,
      capturedAt: Date.now(),
    });
  }

  function buildEminwonContexts() {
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

    return detailContexts.map(normalizeEminwonContext).filter(Boolean);
  }

  function extractPdfFilenameFromText(text) {
    const normalized = extractors.normalizeSpaces(capText(text, PAGE_TEXT_MAX_CHARS));
    return extractors.normalizeSpaces(findPdfName(normalized, isFilenameForbidden));
  }

  function buildEminwonContextsFromVisibleRows() {
    const facts = extractors.extractTableFactsFromDocument(document);
    const checkboxes = Array.from(document.querySelectorAll("input[type='checkbox']")).filter(isFileCheckbox);
    const files = [];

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

  function sendContext(context) {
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

  function childFrames() {
    return Array.from(document.querySelectorAll('iframe, frame')).filter((frame) => frame && frame.contentWindow);
  }

  function accessibleChildDocuments() {
    return childFrames()
      .map((frame) => {
        try {
          return frame.contentDocument || frame.contentWindow.document;
        } catch (_error) {
          return null;
        }
      })
      .filter((doc) => doc && doc !== document);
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
        storeBridgedEminwonContexts(response.contexts);
      }
    });
  }

  function getClosestText(element) {
    const row = element && element.closest ? element.closest('tr, li') : null;
    if (row) {
      return extractors.normalizeSpaces(row.textContent);
    }

    const ownerDoc = (element && element.ownerDocument) || document;
    const rootBody = ownerDoc && ownerDoc.body;
    let current = element && element.parentElement;
    let fallback = extractors.normalizeSpaces(
      (element && element.getAttribute && element.getAttribute('title')) || (element && element.textContent),
    );
    for (let depth = 0; current && current !== rootBody && depth < 4; depth += 1) {
      const text = extractors.normalizeSpaces(current.textContent);
      fallback = fallback || text;
      if (PDF_FILENAME_PATTERN.test(text) || EMINWON_FILE_CHECKBOX_HEADER_PATTERN.test(text)) {
        return text;
      }
      current = current.parentElement;
    }
    return fallback;
  }

  function isFileCheckbox(checkbox) {
    const attrs = [checkbox.id || '', checkbox.name || '', checkbox.className || ''].join(' ').toLowerCase();
    if (/checkall|allcheck|selectall|\ball\b/.test(attrs)) {
      return false;
    }
    const rowText = getClosestText(checkbox);
    if (EMINWON_FILE_CHECKBOX_HEADER_PATTERN.test(rowText) && !PDF_FILENAME_PATTERN.test(rowText)) {
      return false;
    }
    return true;
  }

  function getEminwonFileCheckboxes(contexts, rootDoc) {
    const expectedCount = contexts.length;
    if (expectedCount === 0) {
      return [];
    }
    const doc = rootDoc || document;
    const checkboxes = Array.from(doc.querySelectorAll("input[type='checkbox']")).filter(isFileCheckbox);
    const rowsWithPdf = checkboxes.filter((checkbox) => PDF_FILENAME_PATTERN.test(getClosestText(checkbox)));

    if (rowsWithPdf.length === expectedCount + 1) {
      return rowsWithPdf.slice(-expectedCount);
    }
    if (rowsWithPdf.length >= expectedCount) {
      return rowsWithPdf.slice(0, expectedCount);
    }
    if (checkboxes.length >= expectedCount) {
      return checkboxes.slice(-expectedCount);
    }
    return checkboxes;
  }

  function checkedFileIndexes(checkboxes) {
    return checkboxes.map((checkbox, index) => (checkbox.checked ? index : -1)).filter((index) => index >= 0);
  }

  function dispatchMouseEvent(element, type) {
    if (!element || typeof element.dispatchEvent !== 'function') {
      return true;
    }
    const view = (element.ownerDocument && element.ownerDocument.defaultView) || window;
    return element.dispatchEvent(
      new view.MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view,
      }),
    );
  }

  function dispatchSimpleEvent(element, type) {
    if (!element || typeof element.dispatchEvent !== 'function') {
      return true;
    }
    const view = (element.ownerDocument && element.ownerDocument.defaultView) || window;
    return element.dispatchEvent(new view.Event(type, { bubbles: true }));
  }

  function activateElement(element) {
    if (!element) {
      return;
    }
    if (typeof element.focus === 'function') {
      element.focus({ preventScroll: true });
    }
    dispatchMouseEvent(element, 'mousedown');
    dispatchMouseEvent(element, 'mouseup');
    if (typeof element.click === 'function') {
      element.click();
    } else {
      dispatchMouseEvent(element, 'click');
    }
  }

  function setCheckboxChecked(checkbox, checked) {
    if (!checkbox) {
      return;
    }
    if (checkbox.checked !== checked && typeof checkbox.click === 'function' && !checkbox.disabled) {
      activateElement(checkbox);
    }
    if (checkbox.checked === checked) {
      return;
    }
    checkbox.checked = checked;
    dispatchSimpleEvent(checkbox, 'input');
    dispatchSimpleEvent(checkbox, 'change');
  }

  function isEnabledControl(control) {
    return (
      Boolean(control) &&
      !control.disabled &&
      control.getAttribute('aria-disabled') !== 'true' &&
      control.getAttribute('disabled') === null
    );
  }

  function isVisibleControl(control) {
    if (!control) {
      return false;
    }
    if (control.offsetParent !== null) {
      return true;
    }
    const rects = control.getClientRects ? control.getClientRects() : [];
    return rects && rects.length > 0;
  }

  function controlPriority(control) {
    let score = 0;
    if (isVisibleControl(control)) {
      score += 4;
    }
    if (isEnabledControl(control)) {
      score += 4;
    }
    const text = extractors.controlSearchText(control);
    if (/^\s*\uB2E4\uC6B4\uB85C\uB4DC\s*$/.test(text)) {
      score += 3;
    }
    if (/\uC804\uCCB4|\uBAA8\uB450|zip/i.test(text)) {
      score -= 5;
    }
    return score;
  }

  function getEminwonRegularDownloadButton(triggerControl, rootDoc) {
    if (extractors.classifyEminwonDownloadControl(triggerControl) === 'download') {
      return triggerControl;
    }

    const doc = rootDoc || document;
    const controls = Array.from(doc.querySelectorAll(EMINWON_CONTROL_SELECTOR))
      .filter(
        (control) =>
          control !== triggerControl &&
          isEnabledControl(control) &&
          extractors.classifyEminwonDownloadControl(control) === 'download',
      )
      .sort((left, right) => controlPriority(right) - controlPriority(left));
    return controls[0] || null;
  }

  function createPlanFailure(reason, detail) {
    return {
      ok: false,
      reason,
      detail: detail || {},
    };
  }

  function createPlanSuccess(plan) {
    return Object.assign({ ok: true }, plan);
  }

  function uniqueDocuments(docs) {
    const seen = [];
    (docs || []).forEach((doc) => {
      if (doc && !seen.includes(doc)) {
        seen.push(doc);
      }
    });
    return seen;
  }

  function eminwonControlDocuments(control) {
    const docs = [];
    if (control && control.ownerDocument) {
      docs.push(control.ownerDocument);
    }
    docs.push(document);
    accessibleChildDocuments().forEach((doc) => docs.push(doc));
    return uniqueDocuments(docs);
  }

  function buildEminwonDownloadPlanInDocument(rootDoc, control, forcedTriggerKind, contexts) {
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

  function buildEminwonDownloadPlan(control, forcedTriggerKind) {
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

  function sendSingleEminwonContextForNativeDownload(control) {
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
        targetIndex = selected[0];
      }
    }

    if (targetIndex >= 0 && contexts[targetIndex]) {
      sendContext(contexts[targetIndex]);
    }
  }

  function eminwonMetadataFromContext(context) {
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

  function restoreCheckboxes(checkboxes, originalStates) {
    checkboxes.forEach((checkbox, index) => {
      setCheckboxChecked(checkbox, Boolean(originalStates[index]));
    });
  }

  function contextForQueueDownload(plan, targetIndex, position) {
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

  function stopDownloadEvent(event) {
    event.preventDefault();
    if (event.stopImmediatePropagation) {
      event.stopImmediatePropagation();
    } else {
      event.stopPropagation();
    }
  }

  function clickEminwonDownloadButton(button) {
    eminwonQueueClickInProgress = true;
    try {
      activateElement(button);
    } finally {
      eminwonQueueClickInProgress = false;
    }
  }

  function settleEminwonQueueWaiter(result) {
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

  function matchesEminwonQueueWaiter(message) {
    if (!eminwonQueueWaiter || !message) {
      return false;
    }
    return (
      message.queueBatchId === eminwonQueueWaiter.queueBatchId &&
      String(message.queueOrder || '') === String(eminwonQueueWaiter.queueOrder || '')
    );
  }

  function waitForEminwonQueueDownloadStart(context, done) {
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

  function runEminwonDownloadQueue(plan, options) {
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

      const targetIndex = plan.targetIndexes[position];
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

  function handleEminwonDownloadIntercept(event) {
    if (!extensionEnabled) {
      return false;
    }

    const control = event.target && event.target.closest ? event.target.closest(EMINWON_CONTROL_SELECTOR) : null;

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

    if (!plan.ok || plan.targetIndexes.length <= 1) {
      if (triggerKind === 'all') {
        debugWarn('e-minwon ZIP trigger observed without local queue plan', {
          reason: plan.reason || 'single-target',
          detail: plan.detail || {
            targetCount: plan.targetIndexes && plan.targetIndexes.length,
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

  function captureDownloadIntent(event) {
    if (!extensionEnabled) {
      return;
    }

    const control =
      event.target && event.target.closest
        ? event.target.closest('a, button, input, [onclick], [data-url], [data-filename]')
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

    const context = buildContext(control);
    sendContext(context);
  }

  // B2(PLAN.md 8절): 원래는 pointerdown·mousedown·click(그리고 Enter keydown) 모두에서 우회를 돌려, 한 번 누르면
  // 각 행의 다운로드가 여러 번 눌렸다. 이제 행 클릭은 click에서만 예약하고(키보드로 누르면 브라우저가 click을 만든다),
  // 같은 버튼을 짧은 시간에 다시 누른 것은 무시한다. pointerdown·mousedown은 원래처럼 사이트의 ZIP 시작만 막는다.
  // keydown은 막지 않는다(막으면 브라우저가 click을 만들지 않는다).
  const ZIP_INTERCEPT_DEBOUNCE_MS = 1000;
  let lastZipIntercept = { control: null, at: 0 };

  function handleZipDownloadIntercept(event) {
    const suppressOnly = event && (event.type === 'pointerdown' || event.type === 'mousedown');
    if (!extensionEnabled || !event || (event.type !== 'click' && !suppressOnly)) {
      return;
    }

    const control = event.target && event.target.closest ? event.target.closest(EMINWON_CONTROL_SELECTOR) : null;

    if (!control) {
      return;
    }

    let combinedText =
      (control.textContent || '').trim() +
      ' ' +
      (control.value || '') +
      ' ' +
      (control.getAttribute('title') || '') +
      ' ' +
      (control.getAttribute('alt') || '') +
      ' ' +
      (control.getAttribute('class') || '') +
      ' ' +
      (control.getAttribute('id') || '');

    const images = control.querySelectorAll('img');
    for (const img of images) {
      combinedText +=
        ' ' +
        (img.getAttribute('alt') || '') +
        ' ' +
        (img.getAttribute('title') || '') +
        ' ' +
        (img.getAttribute('src') || '');
    }
    combinedText = extractors.normalizeSpaces(combinedText);

    const source = (control.getAttribute('href') || '') + ' ' + (control.getAttribute('onclick') || '');

    const isZipTrigger =
      /일괄\s*다운|전체\s*다운|선택\s*다운|묶음\s*다운|모두\s*다운|일괄\s*내려받기|전체\s*내려받기|선택\s*내려받기|묶음\s*내려받기|모두\s*내려받기/i.test(
        combinedText,
      ) ||
      (/zip/i.test(combinedText) && /down|다운/i.test(combinedText)) ||
      (/all/i.test(combinedText) && /down|다운/i.test(combinedText)) ||
      /fn_getZip|ZipDownload|fileZip|zipDown|allDown|all_down|down_all|downloadAll|allDownload|allFileDown|fn_all_download|fn_download_all|fn_file_all_down/i.test(
        source,
      );

    if (!isZipTrigger) {
      return;
    }

    const isSelectTrigger = /선택\s*다운|선택\s*내려받기/i.test(combinedText) || /select/i.test(combinedText);

    const checkboxes = Array.from(document.querySelectorAll("input[type='checkbox']")).filter(
      (cb) =>
        cb.id !== 'checkAll' &&
        cb.id !== 'allCheck' &&
        !cb.classList.contains('all') &&
        !cb.classList.contains('checkAll'),
    );

    const checkedBoxes = checkboxes.filter((cb) => cb.checked);

    let targetButtons = [];

    if (checkedBoxes.length > 0) {
      checkedBoxes.forEach((cb) => {
        const row = cb.closest('tr, li, div');
        if (!row) return;
        const btn = Array.from(row.querySelectorAll('a, button, img, input')).find(
          (el) => el !== control && extractors.isDownloadControl(el),
        );
        if (btn) {
          targetButtons.push(btn);
        }
      });
    } else {
      if (isSelectTrigger) {
        return;
      }

      if (checkboxes.length > 0) {
        checkboxes.forEach((cb) => {
          const row = cb.closest('tr, li, div');
          if (!row) return;
          const btn = Array.from(row.querySelectorAll('a, button, img, input')).find(
            (el) => el !== control && extractors.isDownloadControl(el),
          );
          if (btn) {
            targetButtons.push(btn);
          }
        });
      }

      if (targetButtons.length === 0) {
        targetButtons = Array.from(document.querySelectorAll('a, button, img, input')).filter(
          (el) => el !== control && extractors.isDownloadControl(el),
        );
      }
    }

    targetButtons = Array.from(new Set(targetButtons));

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
        btn.click();
      }, delay);
      delay += 300;
    });
  }

  function handleDownloadIntercept(event) {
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
      if (!view || !hasRaonUploadControls(doc) || doc[EMINWON_CHILD_INTERCEPT_MARK]) {
        return;
      }
      doc[EMINWON_CHILD_INTERCEPT_MARK] = true;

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
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
