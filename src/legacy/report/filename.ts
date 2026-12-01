// @ts-nocheck -- 1단계 이식 코드. 타입은 해당 코드를 다시 쓰는 단계에서 붙인다(PLAN.md 6.4).
// 원본: legacy-archreport/src/filename.js. 1단계 이식: 본문 로직은 그대로 두고 모듈 형식만 바꿨다.
import * as coreSanitize from '../../core/format/sanitize';
import * as coreRender from '../../core/format/render';
import { templateUsesField } from '../../core/format/template';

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

const DEFAULT_TEMPLATE = [
  { kind: 'field', value: 'agency' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'year' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'reportTitle' },
];

const DEFAULT_SETTINGS = {
  enabled: true,
  template: DEFAULT_TEMPLATE,
};

const SEPARATOR_VALUES = {
  space: ' ',
  commaSpace: ', ',
  underscore: '_',
  hyphen: '-',
  openParen: '(',
  closeParen: ')',
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeSpaces(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeComparable(value) {
  return normalizeSpaces(value)
    .replace(/[ㆍ·]/g, '')
    .replace(/[(){}\[\]<>「」『』,.;:，。·ㆍ\-_\s]/g, '')
    .toLowerCase();
}

const DOCUMENT_EXTENSIONS = /^\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/;
const MIME_EXTENSIONS = {
  'application/pdf': '.pdf',
  'application/x-pdf': '.pdf',
  'application/haansofthwp': '.hwp',
  'application/x-hwp': '.hwp',
  'application/vnd.hancom.hwp': '.hwp',
  'application/vnd.hancom.hwpx': '.hwpx',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/zip': '.zip',
  'application/epub+zip': '.epub',
};

function stripPdfExtension(value) {
  return String(value || '').replace(/\.pdf$/i, '');
}

function stripKnownExtension(value) {
  return String(value || '').replace(
    /\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/i,
    '',
  );
}

function extensionFromFilename(filename) {
  const clean = String(filename || '').split(/[?#]/)[0];
  const match = clean.match(/\.([A-Za-z0-9]{1,8})$/);
  return match ? `.${match[1].toLowerCase()}` : '';
}

// 실제 문서 형식을 알려주는 확장자만 신뢰한다(.do, .ajax, .jsp 등 서버 스크립트 확장자 배제).
function chooseExtension(originalFilename, downloadItem) {
  const item = downloadItem || {};
  const mime = String(item.mime || '')
    .toLowerCase()
    .split(';')[0]
    .trim();
  const candidates = [
    extensionFromFilename(item.filename),
    MIME_EXTENSIONS[mime] || '',
    // 2.9(PLAN.md S7): 페이지가 보낸 originalFilename은 형식 판정에 쓰지 않는다(페이지가 형식을 속일 수 있다).
    extensionFromFilename(item.finalUrl || item.url),
  ];
  return candidates.find((ext) => ext && DOCUMENT_EXTENSIONS.test(ext)) || '.pdf';
}

function filenameFromUrl(url) {
  if (!url) {
    return '';
  }
  try {
    const parsed = new URL(url, 'https://example.invalid');
    const fileParam =
      parsed.searchParams.get('file') || parsed.searchParams.get('fileName') || parsed.searchParams.get('filename');
    if (fileParam) {
      return decodeURIComponent(fileParam.split('/').pop() || '');
    }
    return decodeURIComponent(parsed.pathname.split('/').pop() || '');
  } catch (_error) {
    const withoutQuery = String(url).split(/[?#]/)[0];
    try {
      return decodeURIComponent(withoutQuery.split('/').pop() || '');
    } catch (_decodeError) {
      return withoutQuery.split('/').pop() || '';
    }
  }
}

function byteLength(value) {
  const text = String(value || '');
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(text).length;
  }
  if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') {
    return Buffer.byteLength(text, 'utf8');
  }
  return text.length;
}

// 코드포인트 단위로 잘라 서로게이트 페어(이모지 등)가 반쪽만 남지 않게 한다.
function truncateToByteLength(value, maxBytes) {
  const text = String(value || '');
  const limit = Math.max(0, Math.floor(Number(maxBytes) || 0));
  if (limit <= 0) {
    return '';
  }
  if (byteLength(text) <= limit) {
    return text;
  }
  let output = '';
  let used = 0;
  for (const char of text) {
    const size = byteLength(char);
    if (used + size > limit) {
      break;
    }
    output += char;
    used += size;
  }
  return output;
}

// 2.8(PLAN.md S6): 공통 규칙(core/format/sanitize)을 쓴다. 보고서 쪽은 금지 문자를 지운다(원본 동작).
function sanitizeFilenameBase(value, maxLength, maxBytes) {
  const charLimit = Number.isFinite(Number(maxLength)) && Number(maxLength) > 0 ? Math.floor(Number(maxLength)) : 180;
  return coreSanitize.sanitizeFilenameBase(stripKnownExtension(value), {
    replacement: '',
    maxChars: charLimit,
    maxBytes: Number(maxBytes) || 0,
  });
}

function deriveAttachmentTitle(reportTitle, fileTitle, originalFilename) {
  const fileStem = stripKnownExtension(normalizeSpaces(fileTitle || originalFilename || ''));
  const report = normalizeSpaces(reportTitle);
  if (!fileStem) {
    return '';
  }
  if (
    /^(원본|본문|다운로드|download|file|report|includeFileDownLoad|get_item_filedownload|filedownload|downloadfile|filedown)$/i.test(
      fileStem,
    )
  ) {
    return '';
  }
  if (normalizeComparable(fileStem) === normalizeComparable(report)) {
    return '';
  }

  const meaningfulSuffix = fileStem.match(
    /((?:제\s*)?\d+\s*권\s*\([^)]*\)|(?:제\s*)?\d+\s*권|도면\s*\d+|도판\s*\d+|부록\s*\d*|별책|상권|하권|본문|원색도판|사진도판)(?:.*)?$/,
  );
  if (meaningfulSuffix && meaningfulSuffix[1]) {
    return normalizeSpaces(meaningfulSuffix[1]);
  }

  return fileStem;
}

function withDerivedContext(context) {
  const next = Object.assign({}, context || {});
  let urlFilename = filenameFromUrl(next.downloadUrl || '');
  const urlExt = extensionFromFilename(urlFilename);
  if (urlExt && !DOCUMENT_EXTENSIONS.test(urlExt)) {
    urlFilename = '';
  }
  next.originalFilename = normalizeSpaces(next.originalFilename || urlFilename);
  next.fileTitle = normalizeSpaces(next.fileTitle || next.originalFilename);
  next.reportTitle = normalizeSpaces(next.reportTitle || next.title || '');
  next.attachmentTitle = normalizeSpaces(
    next.attachmentTitle || deriveAttachmentTitle(next.reportTitle, next.fileTitle, next.originalFilename),
  );
  next.year = normalizeSpaces(next.year || '');
  next.agency = normalizeSpaces(next.agency || '');
  next.permitNumber = normalizeSpaces(next.permitNumber || '');
  next.siteName = normalizeSpaces(next.siteName || '');
  next.submittedDate = normalizeSpaces(next.submittedDate || '');
  next.province = normalizeSpaces(next.province || '');
  next.district = normalizeSpaces(next.district || '');
  next.sequenceNumber = normalizeSpaces(next.sequenceNumber || '');
  return next;
}

// 3.4(PLAN.md 9.2): 본문은 새 템플릿 엔진(core/format/render)이 만든다. legacy 설정을 새 템플릿으로 바꿔 그린다
// (괄호 칩은 짝으로 동작한다, B12). 정리·길이 제한은 그대로 여기서 한다.
// 3.10: 설정에 프리셋(새 템플릿, settings.preset)이 있으면 그것으로 그린다(백그라운드가 통합 설정에서 넣는다).
function presetOf(settings) {
  return settings && settings.preset && typeof settings.preset === 'object' ? settings.preset : null;
}

function renderTemplate(context, settings, maxLength, maxBytes) {
  const preset = presetOf(settings);
  const activeSettings = settings && Array.isArray(settings.template) ? settings : DEFAULT_SETTINGS;
  return sanitizeFilenameBase(
    preset
      ? coreRender.renderReportPresetText(withDerivedContext(context), preset)
      : coreRender.renderReportText(withDerivedContext(context), activeSettings),
    maxLength,
    maxBytes,
  );
}

function fallbackBase(context, maxLength, maxBytes) {
  const derivedContext = withDerivedContext(context);
  return sanitizeFilenameBase(
    derivedContext.reportTitle || stripKnownExtension(derivedContext.originalFilename) || '국가유산 보고서',
    maxLength,
    maxBytes,
  );
}

function renderFilename(context, settings, downloadItem, options) {
  const derivedContext = withDerivedContext(context);
  const activeSettings = settings && Array.isArray(settings.template) ? settings : DEFAULT_SETTINGS;
  const preset = presetOf(settings);
  const templateHasSequence = preset
    ? templateUsesField(preset, 'sequenceNumber')
    : activeSettings.template.some((token) => token && token.kind === 'field' && token.value === 'sequenceNumber');
  const sequenceSuffix =
    derivedContext.sequenceNumber && !templateHasSequence ? ` ${derivedContext.sequenceNumber}` : '';
  const extension = chooseExtension(derivedContext.originalFilename, downloadItem);
  // 3.11: 통합 설정의 파일명 길이(maxFilenameLength, 40~240)를 쓴다. 없으면 원래처럼 180.
  const configuredLength = Number(settings && settings.maxFilenameLength);
  const maxLength = Number.isFinite(configuredLength) ? Math.min(240, Math.max(40, Math.floor(configuredLength))) : 180;
  const maxBaseLength = Math.max(1, maxLength - sequenceSuffix.length - extension.length);
  const byteBudget = Number(options && options.maxBytes);
  const maxBaseBytes =
    Number.isFinite(byteBudget) && byteBudget > 0
      ? Math.max(1, byteBudget - byteLength(sequenceSuffix) - byteLength(extension))
      : 0;

  const base =
    renderTemplate(derivedContext, preset ? settings : activeSettings, maxBaseLength, maxBaseBytes) ||
    fallbackBase(derivedContext, maxBaseLength, maxBaseBytes) ||
    '보고서';

  return `${base}${sequenceSuffix}${extension}`;
}

// 2.13(PLAN.md S12): 옵션 화면의 레시피 목록에 끌어다 놓은 값을 토큰으로 받기 전에 검사한다.
// 원본은 dataTransfer의 application/json을 JSON.parse해 그대로 넣었다. 웹 페이지에서 끌어온 것도 같은 형식으로 올 수 있다.
// 팔레트에서 끌어온 것(알려진 필드·구분자)만 받고, 필요한 속성만 담은 새 객체를 돌려준다.
function isPaletteToken(token) {
  if (!token || typeof token !== 'object' || typeof token.value !== 'string') {
    return false;
  }
  if (token.kind === 'field') {
    return Object.prototype.hasOwnProperty.call(FIELD_LABELS, token.value);
  }
  if (token.kind === 'separator') {
    return Object.prototype.hasOwnProperty.call(SEPARATOR_VALUES, token.value);
  }
  return false;
}

function paletteTokenFromDropData(data) {
  if (typeof data !== 'string' || !data || data.length > 1000) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(data);
  } catch (_error) {
    return null;
  }
  return isPaletteToken(parsed) ? { kind: parsed.kind, value: parsed.value } : null;
}

function mergeSettings(stored) {
  const settings = Object.assign({}, DEFAULT_SETTINGS, stored || {});
  if (!Array.isArray(settings.template) || settings.template.length === 0) {
    settings.template = clone(DEFAULT_TEMPLATE);
  }
  return settings;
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
