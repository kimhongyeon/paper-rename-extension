// 보고서 다운로드 컨텍스트 정리 (PLAN.md 9.2, 3.12). legacy 보고서 filename 모듈에서 옮겼다(동작은 그대로).
// 콘텐츠 스크립트도 쓰므로 템플릿 엔진·zod를 가져오지 않는다.
import {
  DOCUMENT_EXTENSIONS,
  extensionFromFilename,
  normalizeSpaces,
  reportFilenameFromUrl,
  stripReportExtension,
} from './file-name-parts';

export function normalizeComparable(value: unknown): string {
  return normalizeSpaces(value)
    .replace(/[ㆍ·]/g, '')
    .replace(/[(){}[\]<>「」『』,.;:，。·ㆍ\-_\s]/g, '')
    .toLowerCase();
}

/** 첨부 파일의 제목: 보고서 제목과 같거나 의미 없는 이름이면 빈 문자열, "제2권"·"도판 3" 같은 꼬리가 있으면 그것 */
export function deriveAttachmentTitle(reportTitle: unknown, fileTitle?: unknown, originalFilename?: unknown): string {
  const fileStem = stripReportExtension(normalizeSpaces(fileTitle || originalFilename || ''));
  const report = normalizeSpaces(reportTitle);
  if (!fileStem) return '';
  if (
    /^(원본|본문|다운로드|download|file|report|includeFileDownLoad|get_item_filedownload|filedownload|downloadfile|filedown)$/i.test(
      fileStem,
    )
  ) {
    return '';
  }
  if (normalizeComparable(fileStem) === normalizeComparable(report)) return '';
  const meaningfulSuffix = fileStem.match(
    /((?:제\s*)?\d+\s*권\s*\([^)]*\)|(?:제\s*)?\d+\s*권|도면\s*\d+|도판\s*\d+|부록\s*\d*|별책|상권|하권|본문|원색도판|사진도판)(?:.*)?$/,
  );
  if (meaningfulSuffix && meaningfulSuffix[1]) return normalizeSpaces(meaningfulSuffix[1]);
  return fileStem;
}

export interface ReportContextFields {
  reportTitle: string;
  fileTitle: string;
  originalFilename: string;
  attachmentTitle: string;
  year: string;
  agency: string;
  permitNumber: string;
  siteName: string;
  submittedDate: string;
  province: string;
  district: string;
  sequenceNumber: string;
}

/** 컨텍스트의 글자 필드를 정리하고 원래 파일 이름·첨부 제목을 채운 사본 */
export function withDerivedContext<T extends Record<string, unknown>>(
  context: T | null | undefined,
): T & ReportContextFields {
  const next: Record<string, unknown> = Object.assign({}, context || {});
  let urlFilename = reportFilenameFromUrl(next.downloadUrl || '');
  const urlExt = extensionFromFilename(urlFilename);
  if (urlExt && !DOCUMENT_EXTENSIONS.test(urlExt)) urlFilename = '';
  next.originalFilename = normalizeSpaces(next.originalFilename || urlFilename);
  next.fileTitle = normalizeSpaces(next.fileTitle || next.originalFilename);
  next.reportTitle = normalizeSpaces(next.reportTitle || next.title || '');
  next.attachmentTitle = normalizeSpaces(
    next.attachmentTitle || deriveAttachmentTitle(next.reportTitle, next.fileTitle, next.originalFilename),
  );
  for (const key of [
    'year',
    'agency',
    'permitNumber',
    'siteName',
    'submittedDate',
    'province',
    'district',
    'sequenceNumber',
  ]) {
    next[key] = normalizeSpaces(next[key] || '');
  }
  return next as T & ReportContextFields;
}
