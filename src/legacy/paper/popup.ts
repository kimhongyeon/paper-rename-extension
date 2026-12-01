// @ts-nocheck -- 1단계 이식 코드. 3단계 React 재설계(3.10·3.11)에서 대체된다.
// 원본: legacy-paper/popup/popup.js. 1단계 이식: 즉시 실행 함수를 내보내는 함수로 바꾸고 전역 모듈 참조를 import로 바꿨다.
// 공존 프로토콜 연결 표시(showCoopStatus)는 상대 확장이 없어져 지웠다. 그 밖의 본문은 그대로다.
import {
  CUSTOM_PRESETS_MAX,
  checkPresetName,
  emptyCustomPresets,
  presetNameMessage,
  sanitizeCustomPresets,
} from '../../core/config/custom-presets';
import { injectContentScript, ONE_SHOT_RETRIES, ONE_SHOT_RETRY_MS } from '../../core/ui/one-shot';
import * as citation from './citation';
import * as constants from './constants';
import * as filename from './filename';
import * as metadataModule from './metadata';

export function startPaperPopup() {
  const sampleMetadata = {
    authors: ['김영희', '박철수'],
    titleMain: '근대 문학의 매체성과 독자',
    titleSub: '잡지 문화를 중심으로',
    journalName: '한국문학연구',
    volume: '42',
    issue: '3',
    publisher: '한국문학회',
    year: '2025',
    pageFirst: '15',
    pageLast: '42',
    originalFilename: 'article.pdf',
    source: '샘플',
    pageUrl: '',
  };

  const fieldPalette = [
    { kind: 'field', value: 'authors' },
    { kind: 'field', value: 'year' },
    { kind: 'field', value: 'title' },
    { kind: 'field', value: 'journal' },
    { kind: 'field', value: 'volumeIssue' },
    { kind: 'field', value: 'publisher' },
    { kind: 'field', value: 'pages' },
    { kind: 'field', value: 'originalFilename' },
  ];

  const separatorPalette = [
    { kind: 'separator', value: 'commaSpace', label: ', ' },
    { kind: 'separator', value: 'space', label: '공백' },
    { kind: 'separator', value: 'hyphen', label: '-' },
    { kind: 'separator', value: 'underscore', label: '_' },
    { kind: 'separator', value: 'openParen', label: '(' },
    { kind: 'separator', value: 'closeParen', label: ')' },
  ];

  let settings = filename.safeSettings();
  let currentMetadata = sampleMetadata;
  let dragState = null;
  let dropIndex = null;
  let statusTimer = null;
  const marker = document.createElement('span');
  marker.className = 'insert-marker';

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
  const PRESETS = {
    default: {
      template: [
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'year' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'title' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'journal' },
        { kind: 'separator', value: 'space' },
        { kind: 'field', value: 'volumeIssue' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'publisher' },
      ],
      includePages: false,
    },
    academic: {
      template: [
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'title' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'journal' },
        { kind: 'separator', value: 'space' },
        { kind: 'field', value: 'volumeIssue' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'publisher' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'year' },
      ],
      includePages: false,
    },
    apa: {
      template: [
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'space' },
        { kind: 'separator', value: 'openParen' },
        { kind: 'field', value: 'year' },
        { kind: 'separator', value: 'closeParen' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'title' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'journal' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'volumeIssue' },
      ],
      includePages: false,
    },
    chicago: {
      template: [
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'year' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'title' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'journal' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'volumeIssue' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'publisher' },
      ],
      includePages: false,
    },
    ieee: {
      template: [
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'title' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'journal' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'volumeIssue' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'year' },
      ],
      includePages: false,
    },
    'year-first': {
      template: [
        { kind: 'field', value: 'year' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'commaSpace' },
        { kind: 'field', value: 'title' },
      ],
      includePages: false,
    },
  };

  // 2.13(PLAN.md S13): 원형 없는 객체. 이름은 checkPresetName을 통과한 것만 들어온다.
  let customPresets = emptyCustomPresets();
  const CUSTOM_PRESETS_STORAGE_KEY = 'paperRenameCustomPresets';

  function isSameTemplate(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((token, index) => {
      const other = right[index];
      return (
        token &&
        other &&
        token.kind === other.kind &&
        token.value === other.value &&
        String(token.text || '') === String(other.text || '')
      );
    });
  }

  function renderPresetSelectOptions() {
    if (!els.presetSelect) return;
    const existingGroup = document.getElementById('custom-presets-group');
    if (existingGroup) {
      existingGroup.remove();
    }
    const keys = Object.keys(customPresets);
    if (keys.length === 0) return;

    const group = document.createElement('optgroup');
    group.id = 'custom-presets-group';
    group.label = '사용자 지정 프리셋';

    keys.forEach((key) => {
      const opt = document.createElement('option');
      opt.value = `custom_${key}`;
      opt.textContent = key;
      group.appendChild(opt);
    });
    els.presetSelect.appendChild(group);
  }

  function syncPresetSelect() {
    if (!els.presetSelect) return;
    let found = 'custom';
    for (const [key, preset] of Object.entries(PRESETS)) {
      if (isSameTemplate(settings.template, preset.template) && settings.includePages === preset.includePages) {
        found = key;
        break;
      }
    }
    if (found === 'custom') {
      for (const [key, preset] of Object.entries(customPresets)) {
        if (isSameTemplate(settings.template, preset.template) && settings.includePages === preset.includePages) {
          found = `custom_${key}`;
          break;
        }
      }
    }
    els.presetSelect.value = found;

    if (els.deletePresetBtn) {
      els.deletePresetBtn.style.display = found.startsWith('custom_') ? 'inline-block' : 'none';
    }
  }

  function tokenLabel(token) {
    if (token.kind === 'field') {
      return filename.FIELD_LABELS[token.value] || token.value;
    }
    if (token.kind === 'separator') {
      return (
        separatorPalette.find((item) => item.value === token.value)?.label ||
        filename.resolveSeparator(token) ||
        token.value
      );
    }
    return token.value || '';
  }

  function tokenClass(token) {
    return token.kind === 'separator' ? 'separator' : 'field';
  }

  function save() {
    settings = filename.safeSettings(settings);
    updatePreview();
    syncPresetSelect();
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
      return;
    }
    els.status.textContent = '저장 중';
    chrome.storage.sync.set({ [constants.SETTINGS_STORAGE_KEY]: settings }, () => {
      els.status.textContent = chrome.runtime.lastError ? '저장 실패' : '저장됨';
    });
  }

  function updateEnabledUi() {
    const enabled = settings.enabled !== false;
    els.enabledToggle.checked = enabled;
    els.enabledLabel.textContent = enabled ? '켜짐' : '꺼짐';
    document.body.classList.toggle('disabled-state', !enabled);
  }

  function updatePreview() {
    els.previewOutput.value = filename.renderFilename(
      currentMetadata,
      settings,
      { filename: 'article.pdf' },
      {
        maxBytes: popupByteLimit,
      },
    );
    updateCitation();
  }

  function updateCitation() {
    const citationModule = citation;
    if (!citationModule || !els.citationOutput) {
      return;
    }
    els.citationOutput.value = citationModule.renderFullCitation(currentMetadata, settings);
  }

  function syncMetaInputs() {
    if (!els.metaInputs) {
      return;
    }
    const authorsVal = (currentMetadata.authors || []).join(', ');
    els.metaInputs.authors.value = authorsVal;
    els.metaInputs.authors.title = authorsVal;

    const titleMainVal = currentMetadata.titleMain || '';
    els.metaInputs.titleMain.value = titleMainVal;
    els.metaInputs.titleMain.title = titleMainVal;

    const titleSubVal = currentMetadata.titleSub || '';
    els.metaInputs.titleSub.value = titleSubVal;
    els.metaInputs.titleSub.title = titleSubVal;

    const journalVal = currentMetadata.journalName || '';
    els.metaInputs.journal.value = journalVal;
    els.metaInputs.journal.title = journalVal;

    const volumeVal = currentMetadata.volume || '';
    els.metaInputs.volume.value = volumeVal;
    els.metaInputs.volume.title = volumeVal;

    const issueVal = currentMetadata.issue || '';
    els.metaInputs.issue.value = issueVal;
    els.metaInputs.issue.title = issueVal;

    const publisherVal = currentMetadata.publisher || '';
    els.metaInputs.publisher.value = publisherVal;
    els.metaInputs.publisher.title = publisherVal;

    const yearVal = currentMetadata.year || '';
    els.metaInputs.year.value = yearVal;
    els.metaInputs.year.title = yearVal;

    const pageFirstVal = currentMetadata.pageFirst || '';
    els.metaInputs.pageFirst.value = pageFirstVal;
    els.metaInputs.pageFirst.title = pageFirstVal;

    const pageLastVal = currentMetadata.pageLast || '';
    els.metaInputs.pageLast.value = pageLastVal;
    els.metaInputs.pageLast.title = pageLastVal;

    updateCitation();
  }

  function bindMetaInputs() {
    const bindInput = (id, key, isAuthors = false) => {
      const el = document.getElementById(id);
      if (!el) {
        return;
      }
      el.addEventListener('input', () => {
        const value = el.value;
        el.title = value;
        if (isAuthors) {
          currentMetadata.authors = value
            .split(/[,;；]/)
            .map((x) => x.trim())
            .filter(Boolean);
        } else {
          currentMetadata[key] = value;
          // 학위논문 상태에서 발행기관이나 학술지/권호를 수동 편집하면 구조화된 학위 필드에 가려지지 않도록 해제한다.
          if (key === 'publisher' || (value.trim() && (key === 'journalName' || key === 'volume' || key === 'issue'))) {
            currentMetadata.thesisInstitution = '';
            currentMetadata.thesisDept = '';
            currentMetadata.thesisDegree = '';
          }
        }
        updatePreview();
      });
      el.addEventListener('focus', () => {
        el.select();
      });
    };

    bindInput('meta-authors', 'authors', true);
    bindInput('meta-title-main', 'titleMain');
    bindInput('meta-title-sub', 'titleSub');
    bindInput('meta-journal', 'journalName');
    bindInput('meta-volume', 'volume');
    bindInput('meta-issue', 'issue');
    bindInput('meta-publisher', 'publisher');
    bindInput('meta-year', 'year');
    bindInput('meta-page-first', 'pageFirst');
    bindInput('meta-page-last', 'pageLast');
  }

  function bindTabs() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        tabBtns.forEach((b) => b.classList.remove('active'));
        tabContents.forEach((c) => c.classList.remove('active'));
        btn.classList.add('active');
        const targetEl = document.getElementById(target);
        if (targetEl) {
          targetEl.classList.add('active');
        }
      });
    });
  }

  function bindCopyButtons() {
    const copyToClipboard = (text, button) => {
      if (!text) {
        return;
      }
      navigator.clipboard
        .writeText(text)
        .then(() => {
          if (!button.dataset.originalText) {
            button.dataset.originalText = button.textContent;
          }
          if (button._copyTimer) {
            clearTimeout(button._copyTimer);
          }
          button.textContent = button.classList.contains('copy-btn') ? '복사됨!' : '인용 표기 복사됨!';
          button.classList.add('copied');
          button._copyTimer = setTimeout(() => {
            button.textContent = button.dataset.originalText;
            button.classList.remove('copied');
            button._copyTimer = null;
          }, 1500);
        })
        .catch((err) => {
          console.error('클립보드 복사 실패', err);
        });
    };

    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.target;
        const targetInput = document.getElementById(targetId);
        if (targetInput) {
          copyToClipboard(targetInput.value, btn);
        }
      });
    });

    const copyCitationBtn = document.getElementById('copy-citation');
    if (copyCitationBtn) {
      copyCitationBtn.addEventListener('click', () => {
        if (els.citationOutput) {
          copyToClipboard(els.citationOutput.value, copyCitationBtn);
        }
      });
    }
  }

  function clearMarker() {
    marker.remove();
    els.recipeList.classList.remove('drag-over');
    dropIndex = null;
  }

  function showMarker(index) {
    const chips = Array.from(els.recipeList.querySelectorAll('.chip'));
    const safeIndex = Math.max(0, Math.min(index, chips.length));
    dropIndex = safeIndex;
    els.recipeList.classList.add('drag-over');
    if (safeIndex >= chips.length) {
      els.recipeList.appendChild(marker);
    } else {
      els.recipeList.insertBefore(marker, chips[safeIndex]);
    }
  }

  function insertionIndexFromEvent(event) {
    const chips = Array.from(els.recipeList.querySelectorAll('.chip'));
    if (chips.length === 0) {
      return 0;
    }
    for (let index = 0; index < chips.length; index += 1) {
      const rect = chips[index].getBoundingClientRect();
      const midpoint = rect.left + rect.width / 2;
      if (event.clientY < rect.bottom && event.clientX < midpoint) {
        return index;
      }
      if (event.clientY < rect.bottom && event.clientX >= midpoint && index === chips.length - 1) {
        return index + 1;
      }
    }
    return chips.length;
  }

  function addToken(token, index) {
    const next = filename.clone(token);
    const insertAt = Number.isInteger(index) ? index : settings.template.length;
    settings.template.splice(Math.max(0, Math.min(insertAt, settings.template.length)), 0, next);
    renderRecipe();
    save();
  }

  function moveToken(fromIndex, toIndex) {
    if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= settings.template.length) {
      return;
    }
    let insertAt = Math.max(0, Math.min(toIndex, settings.template.length));
    const [token] = settings.template.splice(fromIndex, 1);
    if (fromIndex < insertAt) {
      insertAt -= 1;
    }
    settings.template.splice(insertAt, 0, token);
    renderRecipe();
    save();
  }

  function removeToken(index) {
    settings.template.splice(index, 1);
    renderRecipe();
    save();
  }

  function renderRecipe() {
    els.recipeList.replaceChildren(); // 원본: innerHTML = "" (같은 동작)
    if (!settings.template.length) {
      const note = document.createElement('span');
      note.className = 'empty-note';
      note.textContent = '항목 칩을 끌어 넣으세요';
      els.recipeList.appendChild(note);
      updatePreview();
      return;
    }
    settings.template.forEach((token, index) => {
      const chip = document.createElement('span');
      chip.className = `chip ${tokenClass(token)}`;
      chip.draggable = true;
      chip.dataset.index = String(index);
      chip.textContent = tokenLabel(token);
      chip.addEventListener('dragstart', (event) => {
        dragState = { source: 'recipe', index, token: filename.clone(token) };
        chip.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', tokenLabel(token));
      });
      chip.addEventListener('dragend', () => {
        chip.classList.remove('dragging');
        dragState = null;
        clearMarker();
      });

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'chip-remove';
      remove.setAttribute('aria-label', `${tokenLabel(token)} 제거`);
      remove.textContent = 'x';
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        removeToken(index);
      });
      chip.appendChild(remove);
      els.recipeList.appendChild(chip);
    });
    updatePreview();
  }

  function renderPalette(container, tokens) {
    container.replaceChildren(); // 원본: innerHTML = "" (같은 동작)
    tokens.forEach((token) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `palette-chip ${tokenClass(token)}`;
      button.draggable = true;
      button.textContent = token.label || tokenLabel(token);
      button.addEventListener('click', () => addToken(token));
      button.addEventListener('dragstart', (event) => {
        dragState = { source: 'palette', token: filename.clone(token) };
        button.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData('text/plain', tokenLabel(token));
      });
      button.addEventListener('dragend', () => {
        button.classList.remove('dragging');
        dragState = null;
        clearMarker();
      });
      container.appendChild(button);
    });
  }

  function bindRecipeDrop() {
    els.recipeList.addEventListener('dragover', (event) => {
      if (!dragState) {
        return;
      }
      event.preventDefault();
      showMarker(insertionIndexFromEvent(event));
      event.dataTransfer.dropEffect = dragState.source === 'recipe' ? 'move' : 'copy';
    });
    els.recipeList.addEventListener('dragleave', (event) => {
      if (!els.recipeList.contains(event.relatedTarget)) {
        clearMarker();
      }
    });
    els.recipeList.addEventListener('drop', (event) => {
      event.preventDefault();
      if (!dragState) {
        clearMarker();
        return;
      }
      const index = Number.isInteger(dropIndex) ? dropIndex : settings.template.length;
      if (dragState.source === 'recipe') {
        moveToken(dragState.index, index);
      } else {
        addToken(dragState.token, index);
      }
      dragState = null;
      clearMarker();
    });
  }

  function loadActiveTabMetadata() {
    if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.query) {
      return;
    }
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (!tab || !tab.id || !chrome.tabs.sendMessage) {
        return;
      }
      const tabUrl = tab.url || '';
      // 2.1: 화면 안내용이라 느슨한 판정을 쓴다.
      const isAcademic = constants.sitePolicy.looksLikeAcademicSite(tabUrl);
      if (els.academicWarning) {
        els.academicWarning.style.display = isAcademic ? 'none' : 'flex';
      }

      const applyPageInfo = (response) => {
        const eligible = response && response.academic === true;
        if (els.academicWarning) els.academicWarning.style.display = eligible ? 'none' : 'flex';
        if (!response || !response.success || !response.metadata || !eligible) {
          if (!eligible) {
            currentMetadata = {
              authors: [],
              titleMain: '',
              titleSub: '',
              journalName: '',
              volume: '',
              issue: '',
              publisher: '',
              year: '',
              pageFirst: '',
              pageLast: '',
              originalFilename: '',
              source: 'unknown',
              pageUrl: tabUrl,
            };
            els.pageSource.textContent = '수동 입력 (비학술 페이지)';
            updatePreview();
            syncMetaInputs();
          }
          return;
        }
        currentMetadata = response.metadata;
        els.pageSource.textContent = response.metadata.source || '현재 페이지';
        updatePreview();
        syncMetaInputs();
      };
      chrome.runtime.sendMessage({ type: constants.MESSAGES.GET_TAB_PAGE_INFO, tabId: tab.id }, (response) => {
        const error = chrome.runtime.lastError;
        if (!error && response && response.success) {
          applyPageInfo(response);
          return;
        }
        // 2.10(PLAN.md S8.2): 콘텐츠 스크립트가 없는 탭(지원 목록에 없고 허용하지 않은 사이트)이면
        // 팝업을 연 지금 activeTab으로 한 번 넣고 다시 묻는다.
        let injected = false;
        const askPage = (attempt) => {
          chrome.tabs.sendMessage(tab.id, { type: constants.MESSAGES.GET_PAGE_INFO }, { frameId: 0 }, (page) => {
            const pageError = chrome.runtime.lastError;
            if (!pageError) {
              applyPageInfo(page);
              return;
            }
            if (!injected) {
              injected = true;
              injectContentScript(chrome, tab.id).then((ok) => {
                if (ok) setTimeout(() => askPage(attempt + 1), ONE_SHOT_RETRY_MS);
                else applyPageInfo(null);
              });
              return;
            }
            if (attempt < ONE_SHOT_RETRIES) setTimeout(() => askPage(attempt + 1), ONE_SHOT_RETRY_MS);
            else applyPageInfo(null);
          });
        };
        askPage(0);
      });
    });
  }

  // ── 서지 내보내기 (.bib / .ris) ──

  function exportBaseName() {
    const rendered = filename.renderFilename(
      currentMetadata || sampleMetadata,
      settings,
      { filename: 'citation.txt' },
      { maxBytes: popupByteLimit },
    );
    // renderFilename은 폴더 접두사와 확장자를 붙여 준다. 여기서는 파일명만 쓴다.
    const withoutFolder = rendered.split('/').pop() || 'citation';
    return filename.stripKnownExtension(withoutFolder) || 'citation';
  }

  function exportText(format) {
    if (!metadataModule) {
      return '';
    }
    const meta = currentMetadata || sampleMetadata;
    return format === 'ris' ? metadataModule.renderRis(meta) : metadataModule.renderBibtex(meta);
  }

  function flashStatus(message) {
    if (!els.status) {
      return;
    }
    if (statusTimer) {
      clearTimeout(statusTimer);
    }
    els.status.textContent = message;
    statusTimer = setTimeout(() => {
      els.status.textContent = '저장됨';
      statusTimer = null;
    }, 1600);
  }

  function copyExport(format) {
    const text = exportText(format);
    if (!text) {
      flashStatus('내보낼 서지가 없습니다');
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => flashStatus(`${format === 'ris' ? 'RIS' : 'BibTeX'} 복사됨`),
      () => flashStatus('복사 실패'),
    );
  }

  // 팝업은 일반 문서 컨텍스트라 blob URL을 만들 수 있다.
  // (서비스 워커에는 URL.createObjectURL이 없어 백그라운드에서는 못 한다.)
  function saveExport(format) {
    const text = exportText(format);
    if (!text) {
      flashStatus('내보낼 서지가 없습니다');
      return;
    }
    const extension = format === 'ris' ? '.ris' : '.bib';
    const target = `${exportBaseName()}${extension}`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const release = () => setTimeout(() => URL.revokeObjectURL(url), 10000);

    // downloads API를 쓰면 팝업이 닫혀도 저장이 끝난다.
    // <a download> 클릭은 팝업이 먼저 닫히면 조용히 취소될 수 있다.
    if (typeof chrome !== 'undefined' && chrome.downloads && chrome.downloads.download) {
      chrome.downloads.download({ url, filename: target, conflictAction: 'uniquify' }, () => {
        const error = chrome.runtime && chrome.runtime.lastError;
        flashStatus(error ? '저장 실패' : `${extension} 저장됨`);
        release();
      });
      return;
    }

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = target;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    release();
    flashStatus(`${extension} 저장됨`);
  }

  function bindExportButtons() {
    if (els.copyBibtex) {
      els.copyBibtex.addEventListener('click', () => copyExport('bibtex'));
    }
    if (els.copyRis) {
      els.copyRis.addEventListener('click', () => copyExport('ris'));
    }
    if (els.saveBibtex) {
      els.saveBibtex.addEventListener('click', () => saveExport('bibtex'));
    }
    if (els.saveRis) {
      els.saveRis.addEventListener('click', () => saveExport('ris'));
    }
  }

  function loadSettings() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
      settings = filename.safeSettings();
      syncStaticInputs();
      renderRecipe();
      updateEnabledUi();
      syncMetaInputs();
      syncPresetSelect();
      return;
    }
    chrome.storage.sync.get([constants.SETTINGS_STORAGE_KEY, CUSTOM_PRESETS_STORAGE_KEY], (result) => {
      settings = filename.safeSettings(result && result[constants.SETTINGS_STORAGE_KEY]);
      customPresets = sanitizeCustomPresets(result && result[CUSTOM_PRESETS_STORAGE_KEY], Object.keys(PRESETS));
      syncStaticInputs();
      renderRecipe();
      updateEnabledUi();
      syncMetaInputs();
      loadActiveTabMetadata();
      renderPresetSelectOptions();
      syncPresetSelect();
    });
  }

  function bindControls() {
    els.enabledToggle.addEventListener('change', () => {
      settings.enabled = els.enabledToggle.checked;
      updateEnabledUi();
      save();
    });
    els.includePages.addEventListener('change', () => {
      settings.includePages = els.includePages.checked;
      save();
    });
    els.maxLength.addEventListener('change', () => {
      settings.maxFilenameLength = Number(els.maxLength.value) || 180;
      save();
    });
    if (els.downloadFolder) {
      els.downloadFolder.addEventListener('change', () => {
        settings.downloadFolder = els.downloadFolder.value;
        save();
        // 저장 시 정리된 값을 입력란에 되돌려 보여준다
        els.downloadFolder.value = String(settings.downloadFolder || '');
      });
    }
    if (els.useCrossref) {
      els.useCrossref.addEventListener('change', () => {
        settings.useCrossref = els.useCrossref.checked;
        save();
      });
    }
    bindExportButtons();
    els.resetTemplate.addEventListener('click', () => {
      settings.template = filename.clone(filename.DEFAULT_TEMPLATE);
      renderRecipe();
      save();
    });
    if (els.presetSelect) {
      els.presetSelect.addEventListener('change', () => {
        const val = els.presetSelect.value;
        if (val === 'custom') return;
        let preset = Object.hasOwn(PRESETS, val) ? PRESETS[val] : null;
        if (!preset && val.startsWith('custom_')) {
          const customKey = val.slice('custom_'.length);
          preset = Object.hasOwn(customPresets, customKey) ? customPresets[customKey] : null;
        }
        if (preset) {
          settings.template = filename.clone(preset.template);
          settings.includePages = preset.includePages;
          syncStaticInputs();
          renderRecipe();
          save();
        }
      });
    }

    if (els.savePresetBtn) {
      els.savePresetBtn.addEventListener('click', () => {
        const name = prompt('새 프리셋 이름을 입력해 주세요:');
        if (!name || !name.trim()) return;
        const check = checkPresetName(name, Object.keys(PRESETS));
        if (!check.ok) {
          alert(presetNameMessage(check.reason));
          return;
        }
        const trimmed = check.name;
        if (!Object.hasOwn(customPresets, trimmed) && Object.keys(customPresets).length >= CUSTOM_PRESETS_MAX) {
          alert(`사용자 프리셋은 ${CUSTOM_PRESETS_MAX}개까지 저장할 수 있습니다.`);
          return;
        }
        const previous = Object.hasOwn(customPresets, trimmed) ? customPresets[trimmed] : null;
        customPresets[trimmed] = {
          template: filename.clone(settings.template),
          includePages: settings.includePages,
        };
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
          chrome.storage.sync.set({ [CUSTOM_PRESETS_STORAGE_KEY]: customPresets }, () => {
            if (chrome.runtime && chrome.runtime.lastError) {
              if (previous) customPresets[trimmed] = previous;
              else delete customPresets[trimmed];
              flashStatus('프리셋 저장 실패');
              return;
            }
            renderPresetSelectOptions();
            syncPresetSelect();
            flashStatus('프리셋 저장됨');
          });
        } else {
          renderPresetSelectOptions();
          syncPresetSelect();
        }
      });
    }

    if (els.deletePresetBtn) {
      els.deletePresetBtn.addEventListener('click', () => {
        const val = els.presetSelect.value;
        if (!val.startsWith('custom_')) return;
        const customKey = val.slice('custom_'.length);
        if (!Object.hasOwn(customPresets, customKey)) return;
        if (confirm(`'${customKey}' 프리셋을 삭제하시겠습니까?`)) {
          delete customPresets[customKey];
          if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
            chrome.storage.sync.set({ [CUSTOM_PRESETS_STORAGE_KEY]: customPresets }, () => {
              void (chrome.runtime && chrome.runtime.lastError);
              renderPresetSelectOptions();
              els.presetSelect.value = 'custom';
              syncPresetSelect();
              flashStatus('프리셋 삭제됨');
            });
          } else {
            renderPresetSelectOptions();
            els.presetSelect.value = 'custom';
            syncPresetSelect();
          }
        }
      });
    }
    if (els.titleBracketMode) {
      els.titleBracketMode.addEventListener('change', () => {
        settings.titleBracketMode = els.titleBracketMode.value;
        save();
      });
    }
    if (els.journalBracketMode) {
      els.journalBracketMode.addEventListener('change', () => {
        settings.journalBracketMode = els.journalBracketMode.value;
        save();
      });
    }
    if (els.thesisDeptMode) {
      els.thesisDeptMode.addEventListener('change', () => {
        settings.thesisDeptMode = els.thesisDeptMode.value;
        save();
      });
    }
    if (els.thesisTitleBracketMode) {
      els.thesisTitleBracketMode.addEventListener('change', () => {
        settings.thesisTitleBracketMode = els.thesisTitleBracketMode.value;
        save();
      });
    }
  }

  function syncStaticInputs() {
    els.includePages.checked = Boolean(settings.includePages);
    els.maxLength.value = String(settings.maxFilenameLength || 180);
    if (els.downloadFolder) {
      els.downloadFolder.value = String(settings.downloadFolder || '');
    }
    if (els.useCrossref) {
      els.useCrossref.checked = settings.useCrossref === true;
    }
    if (els.titleBracketMode) {
      els.titleBracketMode.value = settings.titleBracketMode || 'single';
    }
    if (els.journalBracketMode) {
      els.journalBracketMode.value = settings.journalBracketMode || 'double';
    }
    if (els.thesisDeptMode) {
      els.thesisDeptMode.value = settings.thesisDeptMode || 'none';
    }
    if (els.thesisTitleBracketMode) {
      els.thesisTitleBracketMode.value = settings.thesisTitleBracketMode || 'double';
    }
  }

  function init() {
    els.enabledToggle = document.getElementById('enabled-toggle');
    els.enabledLabel = document.getElementById('enabled-label');
    els.academicWarning = document.getElementById('academic-warning');
    els.downloadFolder = document.getElementById('download-folder');
    els.useCrossref = document.getElementById('use-crossref');
    els.copyBibtex = document.getElementById('copy-bibtex');
    els.copyRis = document.getElementById('copy-ris');
    els.saveBibtex = document.getElementById('save-bibtex');
    els.saveRis = document.getElementById('save-ris');
    els.presetSelect = document.getElementById('preset-select');
    els.savePresetBtn = document.getElementById('save-preset');
    els.deletePresetBtn = document.getElementById('delete-preset');
    els.pageSource = document.getElementById('page-source');
    els.previewOutput = document.getElementById('preview-output');
    els.recipeList = document.getElementById('recipe-list');
    els.fieldPalette = document.getElementById('field-palette');
    els.separatorPalette = document.getElementById('separator-palette');
    els.includePages = document.getElementById('include-pages');
    els.maxLength = document.getElementById('max-length');
    els.resetTemplate = document.getElementById('reset-template');
    els.status = document.getElementById('save-status');
    els.titleBracketMode = document.getElementById('title-bracket-mode');
    els.journalBracketMode = document.getElementById('journal-bracket-mode');
    els.thesisDeptMode = document.getElementById('thesis-dept-mode');
    els.thesisTitleBracketMode = document.getElementById('thesis-title-bracket-mode');

    els.citationOutput = document.getElementById('citation-output');
    els.metaInputs = {
      authors: document.getElementById('meta-authors'),
      titleMain: document.getElementById('meta-title-main'),
      titleSub: document.getElementById('meta-title-sub'),
      journal: document.getElementById('meta-journal'),
      volume: document.getElementById('meta-volume'),
      issue: document.getElementById('meta-issue'),
      publisher: document.getElementById('meta-publisher'),
      year: document.getElementById('meta-year'),
      pageFirst: document.getElementById('meta-page-first'),
      pageLast: document.getElementById('meta-page-last'),
    };

    renderPalette(els.fieldPalette, fieldPalette);
    renderPalette(els.separatorPalette, separatorPalette);
    bindRecipeDrop();
    bindControls();
    bindMetaInputs();
    bindTabs();
    bindCopyButtons();

    loadSettings();
    updatePreview();
  }

  document.addEventListener('DOMContentLoaded', init);
}
