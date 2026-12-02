// 다운로드 파일 이름 (PLAN.md 9.2, 3.12). legacy 논문·보고서 filename 모듈의 renderFilename을 옮겼다(동작은 그대로).
// 본문은 프리셋(새 템플릿)으로 그리고(core/format/render), 여기서 확장자·길이·폴더 접두사·순번을 붙인다.
// 콘텐츠 스크립트는 이 모듈을 쓰지 않는다(템플릿 엔진을 가져온다).
import { renderPaperPresetText, renderReportPresetText } from './render';
import { byteLength, cleanFilenameText, fitFilenameBase, sanitizeFilenameBase } from './sanitize';
import { templateUsesField, type Template } from './template';
import {
  chooseExtension,
  paperFilenameFromUrl,
  stripPaperExtension,
  stripReportExtension,
  type DownloadItemParts,
} from './file-name-parts';
import { withDerivedContext } from './report-context';

export const FILENAME_LENGTH = { min: 40, max: 240, default: 180 } as const;

export interface FilenameOptions {
  /** 파일 이름 한 조각의 UTF-8 바이트 상한(0이나 없음이면 문자 수만 본다. Windows는 0) */
  maxBytes?: number;
}

function clampLength(value: unknown): number {
  const n = Number(value);
  // legacy safeSettings와 같다: 숫자가 아니거나 최솟값보다 작으면 기본값.
  if (!Number.isFinite(n) || n < FILENAME_LENGTH.min) return FILENAME_LENGTH.default;
  return Math.min(FILENAME_LENGTH.max, Math.max(FILENAME_LENGTH.min, Math.floor(n)));
}

function byteBudget(options: FilenameOptions | undefined, used: string): number {
  const budget = Number(options && options.maxBytes);
  return Number.isFinite(budget) && budget > 0 ? Math.max(1, budget - byteLength(used)) : 0;
}

// ── 논문 ──

export interface PaperFilenameSettings {
  preset: Template;
  maxFilenameLength?: number;
  downloadFolder?: string;
  /** D14: 보고서로 표시된 자료(documentType 'report')에 쓸 보고서 쪽 활성 프리셋. 없으면 논문 프리셋으로 짓는다. */
  reportPreset?: Template;
}

type PaperMetaLike = Parameters<typeof renderPaperPresetText>[0] & {
  originalFilename?: unknown;
  year?: unknown;
  documentType?: unknown;
};

/**
 * D14(2026-12-02 사용자 결정): 논문 쪽이 받은 보고서(citation_technical_report_*)의 이름 본문을 보고서 프리셋으로 짓는다.
 * 제목은 논문 프리셋처럼 "제목: 부제", 발간 기관은 발행기관 칸이다. 보고서 쪽 정리(금지 문자를 지운다)를 쓴다. 비면 빈 문자열.
 */
function reportStyleBase(
  meta: PaperMetaLike,
  preset: Template,
  originalStem: string,
  maxChars: number,
  maxBytes: number,
): string {
  const title = [meta.titleMain, meta.titleSub]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(': ');
  const context = {
    reportTitle: title,
    agency: String(meta.publisher || '').trim(),
    year: String(meta.year || '').trim(),
    originalFilename: originalStem,
  };
  return sanitizeReportFilenameBase(renderReportPresetText(context, preset), maxChars, maxBytes);
}

/** 폴더 이름 한 조각. 크롬은 절대 경로·..·예약 문자가 들어오면 제안을 통째로 무시한다. */
export function sanitizeFolderSegment(value: unknown): string {
  const cleaned = cleanFilenameText(value, { replacement: ' ' });
  if (!cleaned) return '';
  return fitFilenameBase(cleaned, { maxChars: 60 });
}

/** 설정한 폴더 경로 → 접두사. {year}는 발행 연도로, 연도를 모르면 그 조각은 빠진다("논문/{year}" → "논문/"). */
export function renderFolderPrefix(meta: { year?: unknown } | null | undefined, downloadFolder: unknown): string {
  const raw = String(downloadFolder || '').trim();
  if (!raw) return '';
  const year = String((meta && meta.year) || '').replace(/\D/g, '');
  const segments = raw
    .replace(/\{\s*year\s*\}/gi, year)
    .split(/[\\/]+/)
    .map(sanitizeFolderSegment)
    .filter(Boolean);
  return segments.length ? `${segments.join('/')}/` : '';
}

/** 논문 쪽 정리: 금지 문자를 공백으로 바꾸고 낫표·꺾쇠 안쪽 공백을 붙인다 */
export function sanitizePaperFilenameBase(value: unknown, maxChars: number, maxBytes: number): string {
  return sanitizeFilenameBase(value, {
    replacement: ' ',
    afterReplace: (text) => text.replace(/\s+([」』〉》≫])/g, '$1').replace(/([「『〈《≪])\s+/g, '$1'),
    maxChars: Number(maxChars) || FILENAME_LENGTH.default,
    maxBytes: Number(maxBytes) || 0,
  });
}

/**
 * 논문 다운로드 이름. 길이 한도는 파일 이름 한 조각에 걸리므로 폴더 접두사는 예산 계산 뒤에 붙인다.
 * 템플릿 결과가 비면 인용문, 그것도 비면 원래 파일 이름, 그것도 없으면 "paper".
 */
export function renderPaperFilename(
  meta: PaperMetaLike | null | undefined,
  settings: PaperFilenameSettings,
  downloadItem?: DownloadItemParts | null,
  options?: FilenameOptions,
): string {
  const source = meta || {};
  const originalFilename = String(
    source.originalFilename ||
      (downloadItem && downloadItem.filename) ||
      paperFilenameFromUrl(downloadItem && (downloadItem.finalUrl || downloadItem.url)) ||
      '',
  );
  const extension = chooseExtension(originalFilename, downloadItem);
  const maxBaseLength = Math.max(1, clampLength(settings.maxFilenameLength) - extension.length);
  const maxBaseBytes = byteBudget(options, extension);
  // B4: 확장자 떼기는 필드 값 전체가 아니라 원래 파일 이름에만 한다.
  const originalStem = stripPaperExtension(originalFilename);
  // D14: 보고서로 표시된 자료는 보고서 프리셋으로. 논문 저장 폴더는 붙이지 않는다(보고서 쪽에는 폴더 설정이 없다). 비면 논문 쪽으로 짓는다.
  if (source.documentType === 'report' && settings.reportPreset) {
    const reportBase = reportStyleBase(source, settings.reportPreset, originalStem, maxBaseLength, maxBaseBytes);
    if (reportBase) return `${reportBase}${extension}`;
  }
  const rendered = renderPaperPresetText({ ...source, originalFilename: originalStem }, settings.preset);
  const base = sanitizePaperFilenameBase(rendered || originalStem || 'paper', maxBaseLength, maxBaseBytes);
  return `${renderFolderPrefix(source, settings.downloadFolder)}${base || 'paper'}${extension}`;
}

// ── 보고서 ──

export interface ReportFilenameSettings {
  preset: Template;
  maxFilenameLength?: number;
}

/** 보고서 쪽 정리: 끝의 문서 확장자를 떼고 금지 문자를 지운다 */
export function sanitizeReportFilenameBase(value: unknown, maxLength?: number, maxBytes?: number): string {
  const charLimit =
    Number.isFinite(Number(maxLength)) && Number(maxLength) > 0
      ? Math.floor(Number(maxLength))
      : FILENAME_LENGTH.default;
  return sanitizeFilenameBase(stripReportExtension(value), {
    replacement: '',
    maxChars: charLimit,
    maxBytes: Number(maxBytes) || 0,
  });
}

/**
 * 보고서 다운로드 이름. 템플릿에 순번이 없고 컨텍스트에 순번이 있으면 뒤에 붙인다(첨부 여러 개).
 * 템플릿 결과가 비면 보고서 제목 → 원래 파일 이름 → "국가유산 보고서".
 */
export function renderReportFilename(
  context: Record<string, unknown> | null | undefined,
  settings: ReportFilenameSettings,
  downloadItem?: DownloadItemParts | null,
  options?: FilenameOptions,
): string {
  const derived = withDerivedContext(context);
  const sequenceSuffix =
    derived.sequenceNumber && !templateUsesField(settings.preset, 'sequenceNumber') ? ` ${derived.sequenceNumber}` : '';
  const extension = chooseExtension(derived.originalFilename, downloadItem);
  const configured = Number(settings.maxFilenameLength);
  const maxLength = Number.isFinite(configured)
    ? Math.min(FILENAME_LENGTH.max, Math.max(FILENAME_LENGTH.min, Math.floor(configured)))
    : FILENAME_LENGTH.default;
  const maxBaseLength = Math.max(1, maxLength - sequenceSuffix.length - extension.length);
  const maxBaseBytes = byteBudget(options, `${sequenceSuffix}${extension}`);
  const base =
    sanitizeReportFilenameBase(renderReportPresetText(derived, settings.preset), maxBaseLength, maxBaseBytes) ||
    sanitizeReportFilenameBase(
      derived.reportTitle || stripReportExtension(derived.originalFilename) || '국가유산 보고서',
      maxBaseLength,
      maxBaseBytes,
    ) ||
    '보고서';
  return `${base}${sequenceSuffix}${extension}`;
}
