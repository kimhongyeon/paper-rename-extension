// 팝업의 미리보기·표시 도우미 (PLAN.md 9.5, 3.10). React와 브라우저 API 없이 테스트할 수 있게 따로 둔다.
// 확장자·길이·폴더 처리는 백그라운드와 같은 core/format/filename이 한다(3.12).
import type { Settings } from '../../core/config/settings';
import { renderPaperPresetCitation, renderReportCitation } from '../../core/format/render';
import { renderPaperBibtex, renderPaperRis } from '../../core/format/paper-export';
import { BUILTIN_PAPER_PRESETS, BUILTIN_REPORT_PRESETS } from '../../core/format/presets';
import { templateUsesField, type FieldKey, type Template } from '../../core/format/template';
import type { EditablePaperField, UserEdits } from '../../core/match/user-edits';
import { renderPaperFilename, renderReportFilename } from '../../core/format/filename';
import { normalizeSpaces, stripPaperExtension } from '../../core/format/file-name-parts';
import { t } from '../i18n';

/** legacy 논문 메타데이터(팝업이 보이고 고치는 모양) */
export interface PaperMeta {
  authors?: string[];
  titleMain?: string;
  titleSub?: string;
  journalName?: string;
  volume?: string;
  issue?: string;
  publisher?: string;
  year?: string;
  pageFirst?: string;
  pageLast?: string;
  doi?: string;
  source?: string;
  pageUrl?: string;
  [key: string]: unknown;
}

/**
 * 파일명 한 조각의 UTF-8 바이트 상한. macOS·리눅스는 255바이트, Windows는 문자 수가 먼저 걸리므로 0(상한 없음).
 * 백그라운드(paper-background의 detectFilenameByteLimit)와 같은 규칙이다.
 */
export function filenameByteLimit(platform: string = navigatorPlatform()): number {
  return /^win|windows/i.test(platform) ? 0 : 235;
}

function navigatorPlatform(): string {
  try {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return String(nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '');
  } catch {
    return '';
  }
}

/** 고친 값을 얹은 서지 */
export function withEdits(original: PaperMeta, edits: UserEdits): PaperMeta {
  return { ...original, ...edits };
}

/** 다운로드 이름 미리보기(백그라운드와 같은 설정·프리셋으로). D14: 보고서로 표시된 자료는 보고서 쪽 활성 프리셋(reportPreset)으로. */
export function paperFilenamePreview(
  meta: PaperMeta,
  preset: Template,
  settings: Settings,
  maxBytes: number,
  reportPreset?: Template,
): string {
  return renderPaperFilename(
    meta,
    { preset, maxFilenameLength: settings.maxFilenameLength, downloadFolder: settings.downloadFolder, reportPreset },
    { filename: 'article.pdf' },
    { maxBytes },
  );
}

/** D14: 보고서로 표시된 자료(citation_technical_report_*)는 보고서 인용문("기관, 연도, 『제목』")으로. */
export function paperCitation(meta: PaperMeta, preset: Template): string {
  if (meta.documentType === 'report') {
    const reportTitle = [meta.titleMain, meta.titleSub]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(': ');
    const citation = renderReportCitation({ reportTitle, agency: meta.publisher, year: meta.year });
    if (citation) return citation;
  }
  return renderPaperPresetCitation(meta, preset);
}

export function paperExport(meta: PaperMeta, format: 'bibtex' | 'ris'): string {
  return format === 'ris' ? renderPaperRis(meta) : renderPaperBibtex(meta);
}

/** .bib·.ris로 저장할 때의 파일 이름(폴더 없이, 확장자를 바꿔) */
export function exportFilename(
  meta: PaperMeta,
  preset: Template,
  settings: Settings,
  format: 'bibtex' | 'ris',
  reportPreset?: Template,
): string {
  const rendered = renderPaperFilename(
    meta,
    { preset, maxFilenameLength: settings.maxFilenameLength, reportPreset },
    { filename: 'citation.txt' },
    { maxBytes: filenameByteLimit() },
  );
  const base = stripPaperExtension(rendered.split('/').pop() || '') || 'citation';
  return `${base}${format === 'ris' ? '.ris' : '.bib'}`;
}

// ── 보고서 ──

/** 팝업이 보이는 보고서 정보(콘텐츠 스크립트의 GET_REPORT_TITLE 응답, session의 reportMetadata_<탭>) */
export interface ReportMeta {
  reportTitle?: string;
  agency?: string;
  year?: string;
  permitNumber?: string;
  siteName?: string;
  submittedDate?: string;
  province?: string;
  district?: string;
  url?: string;
  [key: string]: unknown;
}

// legacy 보고서 옵션(setupCitation)과 같은 규칙: 사이트 안내 문구가 잘못 잡힌 값은 쓰지 않는다.
// 화면 문자열이 아니라 페이지 글자를 거르는 규칙이다(i18n-exempt).
const UNUSABLE_REPORT_TEXT =
  /직접입력|자동\s*연계\s*공개|궁금하신\s*사항|문의하시기\s*바랍니다|국가유산\s*협업포털|각\s*발간기관|조사시도\s*시도|서울\s+부산\s+대구/; // i18n-exempt
const UNUSABLE_REPORT_TITLES = new Set(['발굴조사보고서', '행정정보']); // i18n-exempt

export function cleanReportValue(value: unknown): string {
  const text = normalizeSpaces(value);
  return UNUSABLE_REPORT_TEXT.test(text) ? '' : text;
}

export function isUsableReportMeta(meta: ReportMeta | null | undefined): meta is ReportMeta {
  const title = normalizeSpaces(meta?.reportTitle);
  return (
    Boolean(title) &&
    title.length <= 120 &&
    !UNUSABLE_REPORT_TITLES.has(title.replace(/\s+/g, '')) &&
    !UNUSABLE_REPORT_TEXT.test(title) &&
    !UNUSABLE_REPORT_TEXT.test(normalizeSpaces(meta?.agency))
  );
}

export const REPORT_FIELDS = [
  'reportTitle',
  'agency',
  'year',
  'siteName',
  'permitNumber',
  'submittedDate',
  'province',
  'district',
] as const;

/** 보고서 칸 이름(화면 언어로) */
export function reportFieldLabel(field: (typeof REPORT_FIELDS)[number]): string {
  return t(`fields.report.${field}`);
}

/** 이름 짓기에 쓰는 보고서 컨텍스트(legacy options의 currentContext와 같다) */
export function reportContext(meta: ReportMeta): Record<string, string> {
  const title = cleanReportValue(meta.reportTitle);
  const context: Record<string, string> = {
    reportTitle: title,
    fileTitle: `${title}.pdf`,
    originalFilename: `${title}.pdf`,
  };
  for (const key of REPORT_FIELDS) if (key !== 'reportTitle') context[key] = cleanReportValue(meta[key]);
  return context;
}

export function reportFilenamePreview(
  meta: ReportMeta,
  preset: Template,
  settings: Settings,
  maxBytes: number,
): string {
  return renderReportFilename(
    reportContext(meta),
    { preset, maxFilenameLength: settings.maxFilenameLength },
    undefined,
    {
      maxBytes,
    },
  );
}

// ── 프리셋 고르기 ──

const PAPER_ONLY: FieldKey[] = ['authors', 'journal', 'volumeIssue', 'pages', 'department', 'genre', 'doi'];
const REPORT_ONLY: FieldKey[] = [
  'permitNumber',
  'siteName',
  'province',
  'district',
  'submittedDate',
  'sequenceNumber',
  'attachmentTitle',
];

/** 사용자 프리셋이 어느 쪽에 맞는가. 한쪽에만 있는 필드로 가린다. 둘 다 없거나 둘 다 있으면 양쪽에 보인다. */
export function presetSide(template: Template): 'paper' | 'report' | 'both' {
  const paper = PAPER_ONLY.some((field) => templateUsesField(template, field));
  const report = REPORT_ONLY.some((field) => templateUsesField(template, field));
  if (paper && !report) return 'paper';
  if (report && !paper) return 'report';
  return 'both';
}

export function presetChoices(side: 'paper' | 'report', userPresets: readonly Template[]) {
  return {
    builtin: side === 'paper' ? BUILTIN_PAPER_PRESETS : BUILTIN_REPORT_PRESETS,
    user: userPresets.filter((preset) => presetSide(preset) !== (side === 'paper' ? 'report' : 'paper')),
  };
}

/** 활성 프리셋 ID → 템플릿. 없으면 그쪽 기본 내장 프리셋(백그라운드의 runtime-settings와 같은 규칙) */
export function resolvePreset(side: 'paper' | 'report', id: string, userPresets: readonly Template[]): Template {
  const builtins = side === 'paper' ? BUILTIN_PAPER_PRESETS : BUILTIN_REPORT_PRESETS;
  return (
    builtins.find((preset) => preset.id === id) ??
    userPresets.find((preset) => preset.id === id) ??
    (builtins[0] as Template)
  );
}

// ── 서지 필드 ──

/** 논문 칸 이름(화면 언어로) */
export function paperFieldLabel(field: EditablePaperField): string {
  return t(`fields.paper.${field}`);
}

/** 입력칸에 보일 글자(저자는 쉼표로 잇는다) */
export function fieldText(meta: PaperMeta, field: EditablePaperField): string {
  const value = meta[field];
  return Array.isArray(value) ? value.join(', ') : String(value ?? '');
}

/** 입력칸의 글자 → 고친 값(저자는 쉼표·세미콜론으로 나눈다) */
export function fieldValueFromText(field: EditablePaperField, text: string): string | string[] {
  if (field !== 'authors') return text;
  return text
    .split(/[,;；]/)
    .map((name) => name.trim())
    .filter(Boolean);
}
