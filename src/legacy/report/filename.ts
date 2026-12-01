// @ts-nocheck -- 3.12 이행용 얇은 껍데기. 본문은 core로 옮겼고(core/format/filename, file-name-parts, report-context,
// core/config/legacy-settings) legacy 테스트가 옮긴 뒤에도 같은 결과인지 확인하는 동안만 남는다. 이 커밋 다음에 지운다.
import * as coreSanitize from '../../core/format/sanitize';
import * as coreRender from '../../core/format/render';
import * as parts from '../../core/format/file-name-parts';
import * as reportContext from '../../core/format/report-context';
import * as coreFilename from '../../core/format/filename';
import {
  LEGACY_REPORT_DEFAULT_TEMPLATE,
  normalizeLegacyReportSettings,
  presetFromLegacyReport,
} from '../../core/config/legacy-settings';

// 2.13(S12)의 팔레트 끌어 놓기 검사(옛 옵션 화면용). 옛 옵션 화면을 지워 이 껍데기와 함께 사라진다.
const FIELD_LABELS = {
  reportTitle: '보고서제목',
  attachmentTitle: '첨부파일명',
  year: '발행연도',
  agency: '발행기관',
  permitNumber: '허가번호',
  siteName: '유적명',
  submittedDate: '제출일',
  province: '조사 시도',
  district: '조사 시군구',
  originalFilename: '원본파일명',
  sequenceNumber: '번호',
};
const SEPARATOR_VALUES = {
  space: ' ',
  commaSpace: ', ',
  underscore: '_',
  hyphen: '-',
  openParen: '(',
  closeParen: ')',
};

const DEFAULT_TEMPLATE = LEGACY_REPORT_DEFAULT_TEMPLATE;
const DEFAULT_SETTINGS = { enabled: true, template: DEFAULT_TEMPLATE };
const clone = (value) => JSON.parse(JSON.stringify(value));
const normalizeSpaces = parts.normalizeSpaces;
const normalizeComparable = reportContext.normalizeComparable;
const stripPdfExtension = parts.stripPdfExtension;
const stripKnownExtension = parts.stripReportExtension;
const extensionFromFilename = parts.extensionFromFilename;
const chooseExtension = parts.chooseExtension;
const filenameFromUrl = parts.reportFilenameFromUrl;
const byteLength = coreSanitize.byteLength;
const truncateToByteLength = coreSanitize.truncateToByteLength;
const sanitizeFilenameBase = coreFilename.sanitizeReportFilenameBase;
const deriveAttachmentTitle = reportContext.deriveAttachmentTitle;
const withDerivedContext = reportContext.withDerivedContext;
const mergeSettings = normalizeLegacyReportSettings;

function presetFor(settings) {
  if (settings && settings.preset && typeof settings.preset === 'object') return settings.preset;
  const active = settings && Array.isArray(settings.template) ? settings : DEFAULT_SETTINGS;
  return presetFromLegacyReport(active).template;
}

function renderTemplate(context, settings, maxLength, maxBytes) {
  return sanitizeFilenameBase(
    coreRender.renderReportPresetText(withDerivedContext(context), presetFor(settings)),
    maxLength,
    maxBytes,
  );
}

function renderFilename(context, settings, downloadItem, options) {
  return coreFilename.renderReportFilename(
    context,
    { preset: presetFor(settings), maxFilenameLength: settings && settings.maxFilenameLength },
    downloadItem,
    options,
  );
}

function isPaletteToken(token) {
  if (!token || typeof token !== 'object' || typeof token.value !== 'string') return false;
  if (token.kind === 'field') return Object.prototype.hasOwnProperty.call(FIELD_LABELS, token.value);
  if (token.kind === 'separator') return Object.prototype.hasOwnProperty.call(SEPARATOR_VALUES, token.value);
  return false;
}

function paletteTokenFromDropData(data) {
  if (typeof data !== 'string' || !data || data.length > 1000) return null;
  let parsed;
  try {
    parsed = JSON.parse(data);
  } catch (_error) {
    return null;
  }
  return isPaletteToken(parsed) ? { kind: parsed.kind, value: parsed.value } : null;
}

export {
  DEFAULT_SETTINGS,
  DEFAULT_TEMPLATE,
  FIELD_LABELS,
  SEPARATOR_VALUES,
  byteLength,
  chooseExtension,
  clone,
  deriveAttachmentTitle,
  extensionFromFilename,
  filenameFromUrl,
  mergeSettings,
  normalizeComparable,
  normalizeSpaces,
  isPaletteToken,
  paletteTokenFromDropData,
  renderFilename,
  renderTemplate,
  sanitizeFilenameBase,
  stripKnownExtension,
  stripPdfExtension,
  truncateToByteLength,
  withDerivedContext,
};
