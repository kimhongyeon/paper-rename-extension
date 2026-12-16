// 테스트 전용(3.12). 지운 legacy 보고서 filename 모듈의 이름·인자 그대로 core를 부른다.
// legacy 설정은 마이그레이션과 같은 변환(core/config/legacy-settings)으로 새 템플릿이 되고, 이름은 core/format/filename이 짓는다.
// 이 파일에는 규칙이 없다: legacy 테스트의 기대값이 옮긴 core와 마이그레이션의 출력을 그대로 확인하게 하려는 것이다.
import * as coreSanitize from '../../src/core/format/sanitize';
import * as coreRender from '../../src/core/format/render';
import * as parts from '../../src/core/format/file-name-parts';
import * as reportContext from '../../src/core/format/report-context';
import * as coreFilename from '../../src/core/format/filename';
import {
  LEGACY_REPORT_DEFAULT_TEMPLATE,
  normalizeLegacyReportSettings,
  presetFromLegacyReport,
} from '../../src/core/config/legacy-settings';

// legacy 테스트는 갖가지 모양의 값을 넘긴다(일부러 깨진 값 포함). 껍데기는 그대로 core에 넘긴다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 위 이유
type Loose = any;

const DEFAULT_TEMPLATE = LEGACY_REPORT_DEFAULT_TEMPLATE;
const DEFAULT_SETTINGS = { enabled: true, template: DEFAULT_TEMPLATE };
const clone = (value: Loose) => JSON.parse(JSON.stringify(value));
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

function presetFor(settings?: Loose) {
  if (settings && settings.preset && typeof settings.preset === 'object') return settings.preset;
  const active = settings && Array.isArray(settings.template) ? settings : DEFAULT_SETTINGS;
  return presetFromLegacyReport(active).template;
}

function renderTemplate(context: Loose, settings?: Loose, maxLength?: Loose, maxBytes?: Loose) {
  return sanitizeFilenameBase(
    coreRender.renderReportPresetText(withDerivedContext(context), presetFor(settings)),
    maxLength,
    maxBytes,
  );
}

function renderFilename(context: Loose, settings?: Loose, downloadItem?: Loose, options?: Loose) {
  return coreFilename.renderReportFilename(
    context,
    { preset: presetFor(settings), maxFilenameLength: settings && settings.maxFilenameLength },
    downloadItem,
    options,
  );
}

export {
  DEFAULT_SETTINGS,
  DEFAULT_TEMPLATE,
  byteLength,
  chooseExtension,
  clone,
  deriveAttachmentTitle,
  extensionFromFilename,
  filenameFromUrl,
  mergeSettings,
  normalizeComparable,
  normalizeSpaces,
  renderFilename,
  renderTemplate,
  sanitizeFilenameBase,
  stripKnownExtension,
  stripPdfExtension,
  truncateToByteLength,
  withDerivedContext,
};
