// @ts-nocheck -- 3.12 이행용 얇은 껍데기. 본문은 core로 옮겼고(core/format/filename, file-name-parts, core/config/legacy-settings)
// legacy 테스트가 옮긴 뒤에도 같은 결과인지 확인하는 동안만 남는다. 이 커밋 다음에 지운다.
import * as coreSanitize from '../../core/format/sanitize';
import * as coreRender from '../../core/format/render';
import * as parts from '../../core/format/file-name-parts';
import * as coreFilename from '../../core/format/filename';
import {
  LEGACY_PAPER_DEFAULT_TEMPLATE,
  normalizeLegacyPaperSettings,
  presetFromLegacyPaper,
} from '../../core/config/legacy-settings';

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
