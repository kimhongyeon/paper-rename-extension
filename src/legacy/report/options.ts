// @ts-nocheck -- 1단계 이식 코드. 3단계 React 재설계(3.10·3.11)에서 대체된다.
// 원본: legacy-archreport/options/options.js. 1단계 이식: 즉시 실행 함수를 내보내는 함수로 바꾸고 전역 모듈 참조를 import로 바꿨다.
// 공존 프로토콜 연결 표시(showCoopStatus)는 상대 확장이 없어져 지웠다. 그 밖의 본문은 그대로다.
import * as constants from './constants';
import * as filename from './filename';

export function startReportOptions() {
  const STORAGE_KEY = constants.SETTINGS_STORAGE_KEY;

  const citationTemplate = filename.clone(filename.DEFAULT_TEMPLATE);
  const titleTemplate = [{ kind: 'field', value: 'reportTitle' }];
  const archiveTemplate = [
    { kind: 'field', value: 'agency' },
    { kind: 'separator', value: 'space' },
    { kind: 'field', value: 'year' },
    { kind: 'separator', value: 'space' },
    { kind: 'field', value: 'reportTitle' },
  ];
  const permitTemplate = [
    { kind: 'field', value: 'permitNumber' },
    { kind: 'separator', value: 'space' },
    { kind: 'field', value: 'agency' },
    { kind: 'separator', value: 'commaSpace' },
    { kind: 'field', value: 'year' },
    { kind: 'separator', value: 'commaSpace' },
    { kind: 'field', value: 'reportTitle' },
  ];

  const presets = [
    {
      id: 'citation',
      label: '참고문헌식',
      description: '전북문화재연구원, 2009, 정읍 고부구읍성',
      template: citationTemplate,
    },
    {
      id: 'title',
      label: '제목 중심',
      description: '정읍 고부구읍성',
      template: titleTemplate,
    },
    {
      id: 'archive',
      label: '기관별 정리',
      description: '전북문화재연구원 2009 정읍 고부구읍성',
      template: archiveTemplate,
    },
    {
      id: 'permit',
      label: '허가번호 포함',
      description: '2024-0607 전북문화재연구원, 2009, 정읍 고부구읍성',
      template: permitTemplate,
    },
  ];

  const fieldPalette = [
    { kind: 'field', value: 'reportTitle' },
    { kind: 'field', value: 'attachmentTitle' },
    { kind: 'field', value: 'year' },
    { kind: 'field', value: 'agency' },
    { kind: 'field', value: 'permitNumber' },
    { kind: 'field', value: 'siteName' },
    { kind: 'field', value: 'submittedDate' },
    { kind: 'field', value: 'province' },
    { kind: 'field', value: 'district' },
    { kind: 'field', value: 'originalFilename' },
    { kind: 'field', value: 'sequenceNumber' },
  ];

  const separatorPalette = [
    { kind: 'separator', value: 'space', label: '공백' },
    { kind: 'separator', value: 'commaSpace', label: ', ' },
    { kind: 'separator', value: 'underscore', label: '_' },
    { kind: 'separator', value: 'hyphen', label: '-' },
    { kind: 'separator', value: 'openParen', label: '(' },
    { kind: 'separator', value: 'closeParen', label: ')' },
  ];

  const sampleMain = {
    reportTitle: '정읍 고부구읍성',
    fileTitle: '정읍 고부구읍성.pdf',
    originalFilename: '정읍 고부구읍성.pdf',
    year: '2009',
    agency: '전북문화재연구원',
    permitNumber: '2009-0123',
    siteName: '정읍 고부구읍성',
    submittedDate: '2009-12-18',
    province: '전북',
    district: '정읍시',
  };

  const sampleAttachment = {
    reportTitle: '경주 월성 시·발굴 조사 보고서',
    fileTitle: '경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf',
    originalFilename: '경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf',
    year: '2021',
    agency: '국립경주문화유산연구소',
    permitNumber: '2021-0001',
    siteName: '경주 월성',
    submittedDate: '2022-02-08',
    province: '경북',
    district: '경주시',
    sequenceNumber: '1',
  };

  let settings = filename.mergeSettings();
  let currentContext = sampleMain;
  let draggedRecipeIndex = null;
  let dragInsertIndex = null;
  let insertMarker = null;

  function detectPopupByteLimit() {
    const cap = Number(constants && constants.MAX_FILENAME_BYTES) || 235;
    try {
      if (typeof navigator === 'undefined') return 0;
      const platform = String(
        (navigator.userAgentData && navigator.userAgentData.platform) ||
          navigator.platform ||
          navigator.userAgent ||
          '',
      );
      return /^win|windows/i.test(platform) ? 0 : cap;
    } catch (_error) {
      return 0;
    }
  }
  const popupByteLimit = detectPopupByteLimit();

  const els = {};

  function tokenLabel(token) {
    if (token.kind === 'field') {
      return filename.FIELD_LABELS[token.value] || token.value;
    }
    if (token.kind === 'separator') {
      if (token.value === 'custom') {
        return token.text || '';
      }
      return separatorPalette.find((item) => item.value === token.value)?.label || token.value;
    }
    return token.value || token.text || '';
  }

  function tokenClass(token) {
    if (token.kind === 'field') {
      return 'field';
    }
    if (token.kind === 'separator') {
      return 'separator';
    }
    return 'text';
  }

  function cloneToken(token) {
    return JSON.parse(JSON.stringify(token));
  }

  function templatesEqual(left, right) {
    return JSON.stringify(left || []) === JSON.stringify(right || []);
  }

  function hostMatches(hostname, host) {
    return hostname === host || hostname.endsWith(`.${host}`);
  }

  function isSupportedPageUrl(url) {
    if (
      constants.sitePolicy &&
      // 2.1: 화면 안내용이라 느슨한 판정을 쓴다.
      typeof constants.sitePolicy.looksLikeReportSite === 'function' &&
      constants.sitePolicy.looksLikeReportSite(url)
    ) {
      return true;
    }
    try {
      const hostname = new URL(url).hostname;
      return Object.values(constants.HOSTS).some((host) => hostMatches(hostname, host));
    } catch (_error) {
      return false;
    }
  }

  function isEminwonPageUrl(url) {
    try {
      return hostMatches(new URL(url).hostname, constants.HOSTS.EMINWON);
    } catch (_error) {
      return false;
    }
  }

  function save() {
    settings = filename.mergeSettings(settings);
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
      return;
    }
    els.status.textContent = '저장 중';
    chrome.storage.sync.set({ [STORAGE_KEY]: settings }, () => {
      els.status.textContent = chrome.runtime.lastError ? '저장 실패' : '저장됨';
    });
  }

  function updatePreview() {
    els.previewMain.value = filename.renderFilename(currentContext, settings, undefined, {
      maxBytes: popupByteLimit,
    });
    els.previewAttachment.value = filename.renderFilename(sampleAttachment, settings, undefined, {
      maxBytes: popupByteLimit,
    });
  }

  function updateEnabledUi() {
    const enabled = settings.enabled !== false;
    if (els.enabledToggle) {
      els.enabledToggle.checked = enabled;
    }
    if (els.enabledLabel) {
      els.enabledLabel.textContent = enabled ? '도구 켜짐' : '도구 꺼짐';
    }
    if (els.enabledHelp) {
      els.enabledHelp.textContent = enabled
        ? '파일명 변경과 ZIP 우회가 작동합니다.'
        : '페이지와 다운로드를 건드리지 않습니다.';
    }
    document.body.classList.toggle('tool-disabled', !enabled);
  }

  function addToken(token, index) {
    const next = cloneToken(token);
    if (Number.isInteger(index)) {
      settings.template.splice(index, 0, next);
    } else {
      settings.template.push(next);
    }
    renderRecipe();
    renderPresets();
    save();
  }

  function moveToken(fromIndex, toIndex) {
    if (fromIndex === null || fromIndex < 0 || fromIndex >= settings.template.length) {
      return;
    }
    const [token] = settings.template.splice(fromIndex, 1);
    const adjusted = fromIndex < toIndex ? toIndex - 1 : toIndex;
    settings.template.splice(Math.max(0, adjusted), 0, token);
    renderRecipe();
    renderPresets();
    save();
  }

  function removeToken(index) {
    settings.template.splice(index, 1);
    renderRecipe();
    renderPresets();
    save();
  }

  function applyPreset(preset) {
    settings.template = filename.clone(preset.template);
    renderRecipe();
    renderPresets();
    save();
  }

  function makeChip(token, options) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `chip ${tokenClass(token)}`;
    chip.draggable = true;
    chip.textContent = tokenLabel(token);

    chip.addEventListener('click', () => {
      if (options.palette) {
        addToken(token);
      }
    });

    chip.addEventListener('dragstart', (event) => {
      chip.classList.add('dragging');
      if (options.palette) {
        event.dataTransfer.setData('application/json', JSON.stringify(token));
        event.dataTransfer.effectAllowed = 'copy';
        return;
      }
      draggedRecipeIndex = options.index;
      event.dataTransfer.effectAllowed = 'move';
    });

    chip.addEventListener('dragend', () => {
      chip.classList.remove('dragging');
      clearInsertMarker();
      draggedRecipeIndex = null;
    });

    if (!options.palette) {
      const remove = document.createElement('span');
      remove.className = 'chip-remove';
      remove.textContent = 'x';
      remove.setAttribute('aria-label', '삭제');
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        removeToken(options.index);
      });
      chip.appendChild(remove);
    }

    return chip;
  }

  function clearInsertMarker() {
    if (insertMarker && insertMarker.parentElement) {
      insertMarker.parentElement.removeChild(insertMarker);
    }
    insertMarker = null;
    dragInsertIndex = null;
    els.recipeList.classList.remove('drag-over');
  }

  function recipeChips() {
    return Array.from(els.recipeList.querySelectorAll(':scope > .chip'));
  }

  function getInsertIndex(event) {
    const chips = recipeChips();
    if (chips.length === 0) {
      return 0;
    }

    let best = { distance: Number.POSITIVE_INFINITY, index: chips.length };
    chips.forEach((chip, index) => {
      const rect = chip.getBoundingClientRect();
      const centerY = rect.top + rect.height / 2;
      const beforeDistance = Math.hypot(event.clientX - rect.left, event.clientY - centerY);
      const afterDistance = Math.hypot(event.clientX - rect.right, event.clientY - centerY);
      if (beforeDistance < best.distance) {
        best = { distance: beforeDistance, index };
      }
      if (afterDistance < best.distance) {
        best = { distance: afterDistance, index: index + 1 };
      }
    });

    return best.index;
  }

  function showInsertMarker(index) {
    if (!insertMarker) {
      insertMarker = document.createElement('span');
      insertMarker.className = 'insert-marker';
      insertMarker.setAttribute('aria-hidden', 'true');
    }

    const chips = recipeChips();
    const target = chips[index] || null;
    if (target !== insertMarker.nextSibling) {
      els.recipeList.insertBefore(insertMarker, target);
    }
    dragInsertIndex = index;
    els.recipeList.classList.add('drag-over');
  }

  function renderPresets() {
    els.presetList.textContent = '';
    for (const preset of presets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'preset-button';
      if (templatesEqual(settings.template, preset.template)) {
        button.classList.add('active');
      }
      const strong = document.createElement('strong');
      strong.textContent = preset.label;
      const span = document.createElement('span');
      span.textContent = preset.description;
      button.appendChild(strong);
      button.appendChild(span);
      button.addEventListener('click', () => applyPreset(preset));
      els.presetList.appendChild(button);
    }
  }

  function renderPalette() {
    els.fieldPalette.textContent = '';
    els.separatorPalette.textContent = '';
    for (const token of fieldPalette) {
      els.fieldPalette.appendChild(makeChip(token, { palette: true }));
    }
    for (const token of separatorPalette) {
      els.separatorPalette.appendChild(makeChip(token, { palette: true }));
    }
  }

  function renderRecipe() {
    clearInsertMarker();
    els.recipeList.textContent = '';
    settings.template.forEach((token, index) => {
      els.recipeList.appendChild(makeChip(token, { index }));
    });
    updatePreview();
  }

  function setupRecipeDrop() {
    els.recipeList.addEventListener('dragover', (event) => {
      event.preventDefault();
      showInsertMarker(getInsertIndex(event));
    });

    els.recipeList.addEventListener('dragleave', (event) => {
      if (!els.recipeList.contains(event.relatedTarget)) {
        clearInsertMarker();
      }
    });

    els.recipeList.addEventListener('drop', (event) => {
      event.preventDefault();
      const index = Number.isInteger(dragInsertIndex) ? dragInsertIndex : settings.template.length;
      const paletteToken = event.dataTransfer.getData('application/json');
      clearInsertMarker();
      if (paletteToken) {
        // 2.13(PLAN.md S12): 팔레트의 필드·구분자 토큰만 받는다(웹 페이지에서 끌어온 값은 버린다).
        const token = filename.paletteTokenFromDropData(paletteToken);
        if (token) addToken(token, index);
        return;
      }
      moveToken(draggedRecipeIndex, index);
      draggedRecipeIndex = null;
    });
  }

  function bindControls() {
    els.enabledToggle.addEventListener('change', () => {
      settings.enabled = els.enabledToggle.checked;
      updateEnabledUi();
      save();
    });

    els.resetButton.addEventListener('click', () => {
      settings = filename.mergeSettings({
        enabled: true,
        template: filename.clone(filename.DEFAULT_TEMPLATE),
      });
      updateEnabledUi();
      renderRecipe();
      renderPresets();
      save();
    });

    els.addCustomButton.addEventListener('click', () => {
      const text = filename.normalizeSpaces(els.customText.value);
      if (!text) {
        return;
      }
      addToken({ kind: 'text', value: text });
      els.customText.value = '';
    });

    els.customText.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        els.addCustomButton.click();
      }
    });
  }

  function cacheElements() {
    els.enabledToggle = document.getElementById('enabled-toggle');
    els.enabledLabel = document.getElementById('enabled-toggle-label');
    els.enabledHelp = document.getElementById('enabled-toggle-help');
    els.presetList = document.getElementById('preset-list');
    els.recipeList = document.getElementById('recipe-list');
    els.fieldPalette = document.getElementById('field-palette');
    els.separatorPalette = document.getElementById('separator-palette');
    els.previewMain = document.getElementById('preview-main');
    els.previewAttachment = document.getElementById('preview-attachment');
    els.resetButton = document.getElementById('reset-button');
    els.customText = document.getElementById('custom-text');
    els.addCustomButton = document.getElementById('add-custom-button');
    els.status = document.getElementById('save-status');
  }

  function setupCitation() {
    const citationInput = document.getElementById('citation-input');
    const copyBtn = document.getElementById('copy-citation-btn');
    const unusableMetadataPattern =
      /직접입력|자동\s*연계\s*공개|궁금하신\s*사항|문의하시기\s*바랍니다|국가유산\s*협업포털|각\s*발간기관|조사시도\s*시도|서울\s+부산\s+대구/;
    const unusableCompactTitles = new Set(['발굴조사보고서', '행정정보']);

    if (!citationInput || !copyBtn) return;

    const cleanMetadataValue = (value) => {
      const normalized = filename.normalizeSpaces(value);
      return unusableMetadataPattern.test(normalized) ? '' : normalized;
    };

    const formatCitation = (meta) => {
      const parts = [];
      const agency = cleanMetadataValue(meta && meta.agency);
      const year = cleanMetadataValue(meta && meta.year);
      const reportTitle = cleanMetadataValue(meta && meta.reportTitle);

      if (agency) {
        parts.push(agency);
      }
      if (year) {
        parts.push(year);
      }
      if (reportTitle) {
        parts.push(`『${reportTitle}』`);
      }
      return parts.join(', ');
    };

    const isUsableReportMetadata = (meta) => {
      const title = filename.normalizeSpaces(meta && meta.reportTitle);
      const compactTitle = title.replace(/\s+/g, '');
      return (
        Boolean(title) &&
        title.length <= 120 &&
        !unusableCompactTitles.has(compactTitle) &&
        !unusableMetadataPattern.test(title) &&
        !unusableMetadataPattern.test(filename.normalizeSpaces(meta && meta.agency))
      );
    };

    let copyTimer = null;
    const showCopiedState = () => {
      if (!copyBtn.dataset.originalText) {
        copyBtn.dataset.originalText = copyBtn.textContent;
      }
      if (copyTimer) {
        clearTimeout(copyTimer);
      }
      copyBtn.textContent = '복사됨!';
      copyBtn.style.background = '#15803d';
      copyBtn.style.borderColor = '#15803d';
      copyTimer = setTimeout(() => {
        copyBtn.textContent = copyBtn.dataset.originalText;
        copyBtn.style.background = '';
        copyBtn.style.borderColor = '';
        copyTimer = null;
      }, constants.TIMING.COPIED_STATE_MS);
    };

    copyBtn.addEventListener('click', () => {
      const value = citationInput.value;
      if (!value) {
        return;
      }
      navigator.clipboard
        .writeText(value)
        .then(showCopiedState)
        .catch((err) => {
          console.error('Failed to copy text: ', err);
        });
    });

    if (typeof chrome === 'undefined' || !chrome.tabs) {
      citationInput.value = '(재)한울문화유산연구원, 2026, 『울산 서하리 240-1번지 유적』';
      copyBtn.disabled = false;
      return;
    }

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs[0];
      if (!activeTab || !activeTab.id) {
        citationInput.value = '';
        citationInput.placeholder = '활성 탭이 없습니다.';
        copyBtn.disabled = true;
        return;
      }

      const url = activeTab.url || '';
      const isSupported = isSupportedPageUrl(url);

      if (!isSupported) {
        citationInput.value = '';
        citationInput.placeholder = '보고서 상세 페이지가 아닙니다.';
        copyBtn.disabled = true;
        return;
      }

      // B7(PLAN.md 8절): 보고서 정보는 storage.session에 있다(브라우저를 닫으면 사라진다). 저장된 주소가 지금 탭과
      // 다른 출처면 쓰지 않는다. e-minwon은 정보를 담은 프레임의 주소가 탭 주소와 달라 출처까지만 비교한다.
      const key = `reportMetadata_${activeTab.id}`;
      const area = chrome.storage.session || null;
      const readCache = (callback) =>
        area ? area.get(key, (result) => callback(result && result[key])) : callback(null);
      const sameOrigin = (left, right) => {
        try {
          return new URL(left).origin === new URL(right).origin;
        } catch (_error) {
          return false;
        }
      };
      readCache((stored) => {
        const cached =
          stored && stored.url && (constants.sitePolicy.sameUrl(stored.url, url) || sameOrigin(stored.url, url))
            ? stored
            : null;

        const applyMetadata = (metadata) => {
          const citationValue = formatCitation(metadata);
          citationInput.value = citationValue;
          copyBtn.disabled = !citationValue;

          // Update current preview context with actual metadata
          currentContext = {
            reportTitle: cleanMetadataValue(metadata.reportTitle),
            fileTitle: cleanMetadataValue(metadata.reportTitle) + '.pdf',
            originalFilename: cleanMetadataValue(metadata.reportTitle) + '.pdf',
            year: cleanMetadataValue(metadata.year),
            agency: cleanMetadataValue(metadata.agency),
            permitNumber: cleanMetadataValue(metadata.permitNumber),
            siteName: cleanMetadataValue(metadata.siteName),
            submittedDate: cleanMetadataValue(metadata.submittedDate),
            province: cleanMetadataValue(metadata.province),
            district: cleanMetadataValue(metadata.district),
          };
          updatePreview();
        };

        const askCurrentTab = () => {
          chrome.tabs.sendMessage(activeTab.id, { type: constants.MESSAGES.GET_REPORT_TITLE }, (response) => {
            if (!chrome.runtime.lastError && isUsableReportMetadata(response)) {
              applyMetadata(response);
              return;
            }
            if (isUsableReportMetadata(cached)) {
              applyMetadata(cached);
              return;
            }
            citationInput.value = '';
            citationInput.placeholder = '보고서 상세 페이지가 아닙니다.';
            copyBtn.disabled = true;
          });
        };

        if (isEminwonPageUrl(url)) {
          askCurrentTab();
        } else if (isUsableReportMetadata(cached)) {
          applyMetadata(cached);
        } else {
          // Fallback: Ask content script directly
          chrome.tabs.sendMessage(activeTab.id, { type: constants.MESSAGES.GET_REPORT_TITLE }, (response) => {
            if (chrome.runtime.lastError || !isUsableReportMetadata(response)) {
              citationInput.value = '';
              citationInput.placeholder = '보고서 상세 페이지가 아닙니다.';
              copyBtn.disabled = true;
              return;
            }
            applyMetadata(response);
          });
        }
      });
    });
  }

  function load() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
      renderPresets();
      renderPalette();
      renderRecipe();
      return;
    }

    chrome.storage.sync.get(STORAGE_KEY, (result) => {
      settings = filename.mergeSettings(result && result[STORAGE_KEY]);
      updateEnabledUi();
      renderPresets();
      renderPalette();
      renderRecipe();
    });
  }

  function setupTabs() {
    document.body.classList.add('tab-rename-active');

    const tabButtons = document.querySelectorAll('.tab-nav .tab-btn');
    tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        tabButtons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');

        const targetTab = btn.getAttribute('data-tab');
        if (targetTab === 'citation') {
          document.body.classList.add('tab-citation-active');
          document.body.classList.remove('tab-rename-active');
        } else if (targetTab === 'rename') {
          document.body.classList.add('tab-rename-active');
          document.body.classList.remove('tab-citation-active');
        }
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const isPopup = new URLSearchParams(window.location.search).get('mode') === 'popup';
    if (isPopup) {
      document.body.classList.add('is-popup');
      setupTabs();
    }
    cacheElements();
    setupRecipeDrop();
    bindControls();
    load();
    setupCitation();
  });
}
