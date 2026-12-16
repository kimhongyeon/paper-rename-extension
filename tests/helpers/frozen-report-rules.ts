// legacy 코드를 그대로 얼려 둔 것. 4.14: 본문은 그대로 두고 타입만 붙였다.
// 4.7(PLAN.md 10.3) 시작 전의 보고서 사이트 판정을 얼려 둔 기준. 4.7에서 이 판정을 사이트 어댑터로 바꾸므로, 비교 테스트는
// 살아 있는 함수가 아니라 이 사본과 견준다.
// 원본(604e2ca): src/legacy/report/page-extractors.ts의 parseJsCallArgs·getControlSource·controlSearchText·
// relaxedDownloadControlForHost·parseDownloadControl·isDownloadControl, src/core/capture/report-content.ts의 sourceName.
// 바꾼 것: 호스트를 문서에서 읽지 않고 인수로 받는다(happy-dom 문서에는 호스트가 없다). 본문은 그대로다.
import { capText, FIELD_TEXT_MAX_CHARS } from '../../src/core/config/limits';
import { findPdfName, isLineBreak } from '../../src/core/text/pdf-name';
import { reportFilenameFromUrl } from '../../src/core/format/file-name-parts';

/** 다운로드 컨트롤로 쓰이는 요소(a, button, input, img 등) */
type Control = Element & { value?: string; dataset?: DOMStringMap };

const HOSTS = {
  HERITAGE: 'heritage.go.kr',
  HERITAGE_IP: '116.67.83.213',
  KHS: 'khs.go.kr',
  EMINWON: 'e-minwon.go.kr',
  NRICH: 'nrich.go.kr',
  CIHC: 'cihc.or.kr',
  IHA: 'iha.go.kr',
};
const SOURCES = {
  HERITAGE: 'heritage',
  EMINWON: 'e-minwon',
  NRICH: 'nrich',
  CIHC: 'cihc',
  IHA: 'iha',
  UNKNOWN: 'unknown',
};

/** report-content.ts의 sourceName(location.hostname 대신 인수) */
export function legacySourceName(host: string): string {
  if (host.includes(HOSTS.NRICH)) {
    return SOURCES.NRICH;
  }
  if (host.includes(HOSTS.EMINWON)) {
    return SOURCES.EMINWON;
  }
  if (host.includes(HOSTS.CIHC)) {
    return SOURCES.CIHC;
  }
  if (host.includes(HOSTS.IHA)) {
    return SOURCES.IHA;
  }
  if (host === HOSTS.HERITAGE_IP || host.includes(HOSTS.HERITAGE) || host.includes(HOSTS.KHS)) {
    return SOURCES.HERITAGE;
  }
  return SOURCES.UNKNOWN;
}

function normalizeSpaces(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(value: unknown): string {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _;
    });
}

function parseJsCallArgs(source: unknown, functionName: string) {
  const text = String(source || '');
  const start = text.indexOf(`${functionName}(`);
  if (start < 0) {
    return [];
  }

  const args = [];
  let current = '';
  let quote = '';
  let escaped = false;
  let depth = 0;

  for (let index = start + functionName.length + 1; index < text.length; index += 1) {
    const char = text[index];

    if (quote) {
      if (escaped) {
        current += char;
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      } else {
        current += char;
      }
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }

    if (char === '(') {
      depth += 1;
      current += char;
      continue;
    }

    if (char === ')') {
      if (depth === 0) {
        args.push(normalizeSpaces(current));
        break;
      }
      depth -= 1;
      current += char;
      continue;
    }

    if (char === ',' && depth === 0) {
      args.push(normalizeSpaces(current));
      current = '';
      continue;
    }

    current += char;
  }

  return args.map((arg) => decodeHtmlEntities(arg));
}

function extractFilenameFromUrl(url: string | null | undefined): string {
  if (!url) {
    return '';
  }
  return reportFilenameFromUrl(url);
}

function getControlSource(control: Control | null | undefined): string {
  if (!control) {
    return '';
  }
  const href = control.getAttribute && control.getAttribute('href');
  const onclick = control.getAttribute && control.getAttribute('onclick');
  return `${href || ''} ${onclick || ''}`;
}

function controlSearchText(control: Control | null | undefined): string {
  if (!control) {
    return '';
  }
  let text = [
    control.textContent || '',
    control.value || '',
    control.getAttribute && control.getAttribute('title'),
    control.getAttribute && control.getAttribute('alt'),
    control.getAttribute && control.getAttribute('class'),
    control.getAttribute && control.getAttribute('id'),
  ].join(' ');
  const images = control.querySelectorAll ? control.querySelectorAll('img') : [];
  for (const img of images) {
    text += ' ' + [img.getAttribute('alt'), img.getAttribute('title'), img.getAttribute('src')].join(' ');
  }
  return normalizeSpaces(text);
}

const RELAXED_TEXT_DOWNLOAD_HOSTS = ['digital.khs.go.kr', 'cihc.or.kr', 'iha.go.kr'];
const CIHC_AGENCY = '충남역사문화연구원';

function isRelaxedDownloadHost(hostname: string): boolean {
  const clean = String(hostname || '').toLowerCase();
  return RELAXED_TEXT_DOWNLOAD_HOSTS.some((host) => clean === host || clean.endsWith(`.${host}`));
}

export function legacyRelaxedDownloadControlForHost(control: Control | null | undefined, hostname: string) {
  if (!control || !isRelaxedDownloadHost(hostname)) {
    return null;
  }
  const tag = String(control.tagName || '').toLowerCase();
  if (!/^(a|button|input)$/.test(tag)) {
    return null;
  }
  const text = controlSearchText(control);
  const source = getControlSource(control);
  const isIha = String(hostname).toLowerCase().includes('iha');
  if (isIha) {
    if (!text.includes('다운로드') && !source.includes('getDownloadDataFile')) {
      return null;
    }
    if (text.includes('마이')) {
      return null;
    }
    return {
      sourceKind: 'iha',
      downloadUrl: '',
      originalFilename: '',
      fileTitle: '',
      sequenceNumber: '',
    };
  }
  if (!text || !text.includes('다운로드') || text.includes('마이')) {
    return null;
  }
  const clean = String(hostname).toLowerCase();
  if (clean.includes('cihc')) {
    return {
      sourceKind: 'cihc',
      downloadUrl: '',
      originalFilename: '',
      fileTitle: '',
      agency: CIHC_AGENCY,
      sequenceNumber: '',
    };
  }
  return {
    sourceKind: 'digital-heritage',
    downloadUrl: '',
    originalFilename: '',
    fileTitle: '',
    sequenceNumber: '',
  };
}

/** page-extractors.ts의 parseDownloadControl(호스트는 인수) */
export function legacyParseDownloadControl(control: Control | null | undefined, hostname: string) {
  if (!control) {
    return null;
  }

  const dataset = control.dataset || {};
  const source = getControlSource(control);
  const directUrl = dataset.url || '';
  const directFilename = dataset.filename || '';

  if (directUrl || directFilename || source.includes('fn_getDownLode')) {
    const args = parseJsCallArgs(source, 'fn_getDownLode');
    const downloadUrl = directUrl || args[0] || '';
    const originalFilename = directFilename || extractFilenameFromUrl(downloadUrl);
    return {
      sourceKind: 'heritage',
      downloadUrl,
      originalFilename,
      fileTitle: originalFilename,
      sequenceNumber: dataset.info || '',
    };
  }

  if (source.includes('fnOriFileDownload') || source.includes('fnFileDownload')) {
    const args = parseJsCallArgs(source, source.includes('fnOriFileDownload') ? 'fnOriFileDownload' : 'fnFileDownload');
    const url = args[0] || '';
    const fileIdx = args[1] || '';
    const menuIdx = args[2] || '';
    const item = control.closest && control.closest('li');
    const nearbyText = normalizeSpaces(item ? item.textContent : control.textContent);
    const titleText = control.getAttribute && control.getAttribute('title');
    const bracketTitle = capText(titleText || '', FIELD_TEXT_MAX_CHARS).match(/\[([^\]]+\.pdf)\]/i);
    const pdfText = findPdfName(nearbyText, isLineBreak);
    const fileTitle = normalizeSpaces((bracketTitle && bracketTitle[1]) || pdfText || '');

    return {
      sourceKind: 'nrich',
      downloadUrl: url,
      fileIdx,
      menuIdx,
      originalFilename: fileTitle,
      fileTitle,
      sequenceNumber: '',
    };
  }

  const relaxed = legacyRelaxedDownloadControlForHost(control, hostname);
  if (relaxed) {
    return relaxed;
  }

  return null;
}

/** page-extractors.ts의 isDownloadControl(호스트는 인수) */
export function legacyIsDownloadControl(control: Control | null | undefined, hostname: string): boolean {
  if (!control) {
    return false;
  }
  const source = getControlSource(control);
  const text = controlSearchText(control);

  return Boolean(
    (control.dataset && (control.dataset.url || control.dataset.filename)) ||
    source.includes('fn_getDownLode') ||
    source.includes('fnOriFileDownload') ||
    source.includes('fnFileDownload') ||
    source.includes('fn_file_download') ||
    source.includes('downloadFile') ||
    source.includes('fileDownload') ||
    (text.includes('다운로드') &&
      (source.includes('includeFileDownLoad') || source.includes('download') || source.includes('file'))) ||
    Boolean(legacyRelaxedDownloadControlForHost(control, hostname)),
  );
}
