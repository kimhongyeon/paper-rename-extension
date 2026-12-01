// 파일 이름 조각 도우미 (PLAN.md 9.2, 3.12). legacy 논문·보고서 filename 모듈에서 옮겼다(동작은 그대로).
// 콘텐츠 스크립트도 쓰므로 템플릿 엔진·zod를 가져오지 않는다.
// 논문과 보고서의 원래 구현이 조금 달라(대소문자, 주소의 파일 이름 매개변수 순서) 이름을 나눠 그대로 옮겼다.

/** 실제 문서 형식을 알려 주는 확장자(.do, .jsp, .kci 같은 서버 스크립트 이름은 믿지 않는다) */
export const DOCUMENT_EXTENSIONS =
  /^\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/;

const MIME_EXTENSIONS: Record<string, string> = {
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

export interface DownloadItemParts {
  filename?: unknown;
  mime?: unknown;
  url?: unknown;
  finalUrl?: unknown;
}

export function normalizeSpaces(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 끝의 확장자(소문자, 점 포함). 주소의 ?·# 뒤는 뗀다. 없으면 빈 문자열. */
export function extensionFromFilename(value: unknown): string {
  const clean = String(value || '').split(/[?#]/)[0] as string;
  const match = clean.match(/\.([A-Za-z0-9]{1,8})$/);
  return match ? `.${(match[1] as string).toLowerCase()}` : '';
}

/**
 * 붙일 확장자. 크롬이 정한 이름 → MIME → 다운로드 주소 순으로 문서 확장자만 믿고, 없으면 .pdf.
 * 2.9(S7): 페이지가 보낸 원래 파일 이름은 형식 판정에 쓰지 않는다(페이지가 형식을 속일 수 있다). 그래서 첫 인자는 쓰지 않는다.
 */
export function chooseExtension(_originalFilename: unknown, downloadItem?: DownloadItemParts | null): string {
  const item = downloadItem || {};
  const mime = String(item.mime || '')
    .toLowerCase()
    .split(';')[0]
    ?.trim() as string;
  const candidates = [
    extensionFromFilename(item.filename),
    MIME_EXTENSIONS[mime] || '',
    extensionFromFilename(item.finalUrl || item.url),
  ];
  return candidates.find((ext) => ext && DOCUMENT_EXTENSIONS.test(ext)) || '.pdf';
}

/** 논문: 끝의 확장자가 문서 확장자일 때만 뗀다(B4, 'Node.js'를 지키려고) */
// 3.12: 원래는 확장자를 ?·# 앞에서 찾고 글자 끝에서 그 길이만큼 잘라, "a.pdf?x=1"이 "a.pdf"가 되는 식으로 엉뚱한 글자를 뗐다.
// 이제 글자 끝이 실제로 문서 확장자일 때만 뗀다.
export function stripPaperExtension(value: unknown): string {
  const text = String(value || '');
  const match = text.match(/\.[A-Za-z0-9]{1,8}$/);
  return match && DOCUMENT_EXTENSIONS.test(match[0].toLowerCase()) ? text.slice(0, -match[0].length) : text;
}

/** 보고서: 끝의 문서 확장자를 뗀다(대소문자 무시) */
export function stripReportExtension(value: unknown): string {
  return String(value || '').replace(
    /\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/i,
    '',
  );
}

export function stripPdfExtension(value: unknown): string {
  return String(value || '').replace(/\.pdf$/i, '');
}

function lastSegment(value: string): string {
  return value.split('/').pop() || '';
}

function decodeLoose(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function fallbackFromRaw(url: unknown): string {
  const withoutQuery = String(url).split(/[?#]/)[0] as string;
  return decodeLoose(lastSegment(withoutQuery));
}

/** 논문: 주소에서 파일 이름(filename → fileName → file 매개변수 → 경로 끝) */
export function paperFilenameFromUrl(url: unknown): string {
  if (!url) return '';
  try {
    const parsed = new URL(String(url), 'https://example.invalid');
    const candidates = [
      parsed.searchParams.get('filename'),
      parsed.searchParams.get('fileName'),
      parsed.searchParams.get('file'),
      lastSegment(parsed.pathname),
    ];
    for (const candidate of candidates) {
      if (candidate) return decodeURIComponent(lastSegment(String(candidate)));
    }
  } catch {
    return fallbackFromRaw(url);
  }
  return '';
}

/** 보고서: 주소에서 파일 이름(file → fileName → filename 매개변수 → 경로 끝) */
export function reportFilenameFromUrl(url: unknown): string {
  if (!url) return '';
  try {
    const parsed = new URL(String(url), 'https://example.invalid');
    const fileParam =
      parsed.searchParams.get('file') || parsed.searchParams.get('fileName') || parsed.searchParams.get('filename');
    if (fileParam) return decodeURIComponent(lastSegment(fileParam));
    return decodeURIComponent(lastSegment(parsed.pathname));
  } catch {
    return fallbackFromRaw(url);
  }
}
