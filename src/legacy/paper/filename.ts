// @ts-nocheck -- 1단계 이식 코드. 3단계 새 템플릿 엔진으로 대체되고 3.12에서 삭제되므로 타입을 붙이지 않는다(PLAN.md 6.4).
// 원본: legacy-paper/src/filename.js. 1단계 이식: 본문 로직은 그대로 두고 모듈 형식만 바꿨다.
import * as constants from './constants';
import * as citation from './citation';
import * as coreSanitize from '../../core/format/sanitize';

const FIELD_LABELS = {
  authors: '저자',
  year: '연도',
  title: '논문제목',
  journal: '학술지명',
  volumeIssue: '권호',
  publisher: '발행기관',
  pages: '쪽수',
  originalFilename: '원본파일명',
};

const SEPARATOR_VALUES = {
  space: ' ',
  commaSpace: ', ',
  hyphen: ' - ',
  underscore: '_',
  middleDot: '·',
  openParen: '(',
  closeParen: ')',
};

const DEFAULT_TEMPLATE = [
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
];

// 구 기본 템플릿 — v0.1 이전에 저장된 설정을 새 기본값으로 자동 업그레이드하기 위해 보존
// 사용자가 이 순서를 저장했으면 DEFAULT_TEMPLATE으로 교체한다
// B9: 이 표식이 있는 설정은 옛 기본 템플릿 교체를 이미 거친 것이다.
const TEMPLATE_VERSION = 2;

const OLD_DEFAULT_TEMPLATE = [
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
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'pages' },
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeSpaces(value) {
  return citation.normalizeSpaces
    ? citation.normalizeSpaces(value)
    : String(value || '')
        .replace(/\s+/g, ' ')
        .trim();
}

// B4(PLAN.md 8절): 원래는 끝의 '.영숫자 1~8자'를 모두 지워 'Intro to Node.js'가 'Intro to Node'가 됐다.
// 문서 확장자(DOCUMENT_EXTENSIONS)일 때만 지운다.
function stripKnownExtension(value) {
  const text = String(value || '');
  const extension = extensionFromFilename(text);
  return extension && DOCUMENT_EXTENSIONS.test(extension) ? text.slice(0, -extension.length) : text;
}

function sameTemplate(left, right) {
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

function extensionFromFilename(value) {
  const clean = String(value || '').split(/[?#]/)[0];
  const match = clean.match(/\.([A-Za-z0-9]{1,8})$/);
  return match ? `.${match[1].toLowerCase()}` : '';
}

// 실제 파일 형식을 알려주는 확장자만 믿는다. 다운로드 URL의 경로 끝(.kci, .do, .jsp 등)은
// 서버 스크립트 이름일 뿐이라, 이걸 쓰면 "논문제목.kci"처럼 열리지 않는 파일이 생긴다.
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

function chooseExtension(originalFilename, downloadItem) {
  const item = downloadItem || {};
  const candidates = [
    // Chrome이 Content-Disposition/MIME으로 정한 이름이 실제 파일 형식에 가장 가깝다.
    extensionFromFilename(item.filename),
    MIME_EXTENSIONS[
      String(item.mime || '')
        .toLowerCase()
        .split(';')[0]
        .trim()
    ] || '',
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
    const parsed = new URL(String(url), 'https://example.invalid');
    const candidates = [
      parsed.searchParams.get('filename'),
      parsed.searchParams.get('fileName'),
      parsed.searchParams.get('file'),
      parsed.pathname.split('/').pop(),
    ];
    for (const candidate of candidates) {
      if (candidate) {
        return decodeURIComponent(String(candidate).split('/').pop());
      }
    }
  } catch (_error) {
    const withoutQuery = String(url).split(/[?#]/)[0];
    try {
      return decodeURIComponent(withoutQuery.split('/').pop() || '');
    } catch (_decodeError) {
      return withoutQuery.split('/').pop() || '';
    }
  }
  return '';
}

function safeSettings(settings) {
  const merged = Object.assign({}, constants.DEFAULT_SETTINGS || {}, settings || {});
  // B9(PLAN.md 8절): 옛 기본 템플릿 교체는 표식(templateVersion)이 없는 예전 저장본에만 한 번 한다.
  // 원래는 읽을 때마다 바꿔, 사용자가 같은 순서를 일부러 골라도 지킬 수 없었다. 결과에는 항상 표식을 달아
  // 팝업이 저장하면 표식이 남는다.
  const migrated = Number(merged.templateVersion) >= TEMPLATE_VERSION;
  merged.templateVersion = TEMPLATE_VERSION;
  if (
    !Array.isArray(merged.template) ||
    merged.template.length === 0 ||
    (!migrated && sameTemplate(merged.template, OLD_DEFAULT_TEMPLATE))
  ) {
    merged.template = clone(DEFAULT_TEMPLATE);
  } else {
    merged.template = merged.template
      .filter((token) => token && (token.kind === 'field' || token.kind === 'separator'))
      .map((token) => Object.assign({}, token));
  }
  const maxLen = Number(merged.maxFilenameLength);
  const minLen = constants.MAX_FILENAME_LENGTH_MIN || 40;
  const maxLenCap = constants.MAX_FILENAME_LENGTH_MAX || 240;
  const defaultLen = constants.MAX_FILENAME_LENGTH_DEFAULT || 180;
  if (!Number.isFinite(maxLen) || maxLen < minLen) {
    merged.maxFilenameLength = defaultLen;
  } else {
    merged.maxFilenameLength = Math.min(maxLenCap, Math.max(minLen, Math.floor(maxLen)));
  }
  merged.downloadFolder = String(merged.downloadFolder || '')
    .trim()
    .slice(0, 200);
  merged.useCrossref = merged.useCrossref === true;
  return merged;
}

function resolveSeparator(token) {
  if (!token) {
    return '';
  }
  if (token.value === 'custom') {
    return String(token.text || '');
  }
  return SEPARATOR_VALUES[token.value] || String(token.text || token.value || '');
}

// B1(PLAN.md 8절): 값 사이의 연속 구분자. 원래는 마지막 구분자만 남겨 APA의 ')' + ', '가 ', '가 되고
// ' ' + '('의 공백이 사라졌다(`김영희·박철수(2025, 「제목」`). 이제
// - 괄호가 아닌 구분자는 앞의 괄호 뒤에 붙은 '괄호가 아닌 꼬리'만 바꾼다(빈 필드를 건너뛸 때 마지막 것이 이긴다).
// - 괄호는 접지 않고 붙인다. 단 닫는 괄호가 아직 값이 없는 여는 괄호를 만나면 둘 다 지운다(빈 괄호 방지).
const OPENING_BRACKETS = '([{';
const CLOSING_BRACKETS = ')]}';

function addSeparator(pending, separator) {
  if (!separator) return pending;
  const isBracket = separator.length === 1 && (OPENING_BRACKETS + CLOSING_BRACKETS).includes(separator);
  if (!isBracket) {
    const lastBracket = Math.max(
      ...[...OPENING_BRACKETS, ...CLOSING_BRACKETS].map((bracket) => pending.lastIndexOf(bracket)),
    );
    return pending.slice(0, lastBracket + 1) + separator;
  }
  const closingIndex = CLOSING_BRACKETS.indexOf(separator);
  if (closingIndex >= 0) {
    const opener = pending.lastIndexOf(OPENING_BRACKETS[closingIndex]);
    if (opener >= 0) {
      // 여는 괄호와 이 닫는 괄호 사이에 값이 없었다. 둘 다 지우고 여는 괄호 앞의 구분자를 남긴다.
      return pending.slice(0, opener);
    }
  }
  return pending + separator;
}

function openingBrackets(pending) {
  return [...pending].filter((char) => OPENING_BRACKETS.includes(char)).join('');
}

function closingBrackets(pending) {
  return [...pending].filter((char) => CLOSING_BRACKETS.includes(char)).join('');
}

function renderTemplate(meta, settings) {
  const activeSettings = safeSettings(settings);
  let output = '';
  let pendingSeparator = '';
  let hasValue = false;

  for (const token of activeSettings.template) {
    if (!token || !token.kind) {
      continue;
    }
    if (token.kind === 'separator') {
      pendingSeparator = addSeparator(pendingSeparator, resolveSeparator(token));
      continue;
    }
    const value = citation.fieldValue
      ? citation.fieldValue(token.value, meta, activeSettings)
      : normalizeSpaces(meta && meta[token.value]);
    if (!value) {
      continue;
    }
    // 첫 값 앞에서는 여는 괄호만 남긴다(앞의 쉼표·공백은 버린다).
    output += hasValue ? pendingSeparator : openingBrackets(pendingSeparator);
    output += value;
    hasValue = true;
    pendingSeparator = '';
  }
  // 마지막 값 뒤에서는 닫는 괄호만 남긴다.
  output += closingBrackets(pendingSeparator);

  const compact = citation.compactPunctuation ? citation.compactPunctuation(output) : normalizeSpaces(output);
  return compact || (citation.renderFullCitation ? citation.renderFullCitation(meta, activeSettings) : '');
}

function byteLength(value) {
  const text = String(value || '');
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(text).length;
  }
  // Node 테스트 환경 폴백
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

// 폴더 이름 한 조각을 안전하게 만든다. Chrome은 suggest()에 절대경로,
// 상위 디렉터리(..), 예약 문자가 들어오면 제안을 통째로 무시한다.
// 2.8(PLAN.md S6): 보이지 않는 문자 제거, NFC, Windows 예약 이름, 서로게이트 경계는 공통 규칙(core/format/sanitize)을 쓴다.
function sanitizeFolderSegment(value) {
  const cleaned = coreSanitize.cleanFilenameText(value, { replacement: ' ' });
  if (!cleaned) {
    return '';
  }
  return coreSanitize.fitFilenameBase(cleaned, { maxChars: 60 });
}

// 설정한 폴더 경로를 실제 접두사로 만든다. {year}는 발행연도로 바뀌고,
// 연도를 모르면 그 조각은 통째로 빠진다("논문/{year}" -> "논문/").
function renderFolderPrefix(meta, settings) {
  const raw = String((settings && settings.downloadFolder) || '').trim();
  if (!raw) {
    return '';
  }
  const year = String((meta && meta.year) || '').replace(/\D/g, '');
  const segments = raw
    .replace(/\{\s*year\s*\}/gi, year)
    .split(/[\\/]+/)
    .map(sanitizeFolderSegment)
    .filter(Boolean);
  return segments.length ? `${segments.join('/')}/` : '';
}

// 문자 수 한도(사용자 설정, Windows에서 먼저 걸림)와 UTF-8 바이트 한도(macOS/리눅스에서 먼저 걸림)를 함께 적용한다.
// 2.8(PLAN.md S6): 공통 규칙(core/format/sanitize)을 쓴다. 논문 쪽은 금지 문자를 공백으로 바꾸고 낫표·꺾쇠 안쪽 공백을 붙인다.
function sanitizeFilenameBase(value, maxBaseLength, maxBaseBytes) {
  // B4: 확장자 떼기는 필드 값 전체가 아니라 원래 파일명에만 한다(renderFilename).
  return coreSanitize.sanitizeFilenameBase(value, {
    replacement: ' ',
    afterReplace: (text) => text.replace(/\s+([」』〉》≫])/g, '$1').replace(/([「『〈《≪])\s+/g, '$1'),
    maxChars: Number(maxBaseLength) || 180,
    maxBytes: Number(maxBaseBytes) || 0,
  });
}

// maxBytes는 파일명 한 조각의 UTF-8 바이트 상한이다.
// macOS(APFS)/리눅스(ext4 등)는 255바이트가 한도라 한글 제목이 쉽게 넘치지만,
// Windows(NTFS)는 255 UTF-16 단위라 문자 수 제한이 먼저 걸린다.
// 그래서 호출부(background)가 플랫폼을 보고 필요한 OS에서만 값을 넘긴다.
// 값이 없으면 문자 수 제한만 적용한다.
function renderFilename(meta, settings, downloadItem, options) {
  const activeSettings = safeSettings(settings);
  const source = meta || {};
  const originalFilename =
    source.originalFilename ||
    (downloadItem && downloadItem.filename) ||
    filenameFromUrl(downloadItem && (downloadItem.finalUrl || downloadItem.url)) ||
    '';
  const extension = chooseExtension(originalFilename, downloadItem);
  const maxBaseLength = Math.max(1, activeSettings.maxFilenameLength - extension.length);
  const byteBudget = Number(options && options.maxBytes);
  const maxBaseBytes =
    Number.isFinite(byteBudget) && byteBudget > 0 ? Math.max(1, byteBudget - byteLength(extension)) : 0;
  // renderTemplate 내부에서 이미 빈 결과일 때 renderFullCitation 폴백을 수행하므로
  // 여기서 별도로 fallback 계산을 반복하지 않는다
  const originalStem = stripKnownExtension(originalFilename);
  const rendered = renderTemplate(Object.assign({}, source, { originalFilename: originalStem }), activeSettings);
  const base = sanitizeFilenameBase(rendered || originalStem || 'paper', maxBaseLength, maxBaseBytes);
  // 길이 한도는 경로 전체가 아니라 파일명 한 조각에 걸리므로,
  // 폴더 접두사는 예산 계산이 끝난 뒤에 붙인다.
  return `${renderFolderPrefix(source, activeSettings)}${base || 'paper'}${extension}`;
}

export {
  DEFAULT_TEMPLATE,
  FIELD_LABELS,
  SEPARATOR_VALUES,
  clone,
  chooseExtension,
  extensionFromFilename,
  filenameFromUrl,
  renderFilename,
  renderFolderPrefix,
  renderTemplate,
  sanitizeFolderSegment,
  resolveSeparator,
  safeSettings,
  sanitizeFilenameBase,
  stripKnownExtension,
  truncateToByteLength,
  byteLength,
};
