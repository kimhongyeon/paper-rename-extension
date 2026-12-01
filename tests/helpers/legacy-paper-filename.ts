// @ts-nocheck -- 테스트 전용(3.12). 지운 legacy 논문 filename 모듈의 이름·인자 그대로 core를 부른다.
// legacy 설정은 마이그레이션과 같은 변환(core/config/legacy-settings)으로 새 템플릿이 되고, 이름은 core/format/filename이 짓는다.
// 이 파일에는 규칙이 없다: legacy 테스트의 기대값이 옮긴 core와 마이그레이션의 출력을 그대로 확인하게 하려는 것이다.
import * as coreSanitize from '../../src/core/format/sanitize';
import * as coreRender from '../../src/core/format/render';
import * as parts from '../../src/core/format/file-name-parts';
import * as coreFilename from '../../src/core/format/filename';
import {
  LEGACY_PAPER_DEFAULT_TEMPLATE,
  normalizeLegacyPaperSettings,
  presetFromLegacyPaper,
} from '../../src/core/config/legacy-settings';

const DEFAULT_TEMPLATE = LEGACY_PAPER_DEFAULT_TEMPLATE;
const clone = (value) => JSON.parse(JSON.stringify(value));
const stripKnownExtension = parts.stripPaperExtension;
const extensionFromFilename = parts.extensionFromFilename;
const chooseExtension = parts.chooseExtension;
const filenameFromUrl = parts.paperFilenameFromUrl;
const safeSettings = normalizeLegacyPaperSettings;
const byteLength = coreSanitize.byteLength;
const truncateToByteLength = coreSanitize.truncateToByteLength;
const sanitizeFolderSegment = coreFilename.sanitizeFolderSegment;
const sanitizeFilenameBase = coreFilename.sanitizePaperFilenameBase;

function renderFolderPrefix(meta, settings) {
  return coreFilename.renderFolderPrefix(meta, settings && settings.downloadFolder);
}

function presetFor(settings) {
  if (settings && settings.preset && typeof settings.preset === 'object') return settings.preset;
  const active = safeSettings(settings);
  return presetFromLegacyPaper(active, active).template;
}

function renderTemplate(meta, settings) {
  return coreRender.renderPaperPresetText(meta, presetFor(settings));
}

function renderFilename(meta, settings, downloadItem, options) {
  const active = safeSettings(settings);
  return coreFilename.renderPaperFilename(
    meta,
    { preset: presetFor(settings), maxFilenameLength: active.maxFilenameLength, downloadFolder: active.downloadFolder },
    downloadItem,
    options,
  );
}

export {
  DEFAULT_TEMPLATE,
  clone,
  chooseExtension,
  extensionFromFilename,
  filenameFromUrl,
  renderFilename,
  renderFolderPrefix,
  renderTemplate,
  sanitizeFolderSegment,
  safeSettings,
  sanitizeFilenameBase,
  stripKnownExtension,
  truncateToByteLength,
  byteLength,
};
