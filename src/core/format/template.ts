// 새 템플릿 엔진 (PLAN.md 9.2, 3.3). BibItem과 토큰 배열로 파일명·인용문을 만든다.
// 렌더링 규칙:
// 1. 빈 필드는 건너뛴다.
// 2. text 토큰은 양옆에 출력된 값이 있을 때만 나온다. 연속된 text는 마지막 것만 쓴다(빈 필드를 건너뛸 때).
// 3. group은 안에 출력된 값이 하나도 없으면 prefix·suffix까지 통째로 빠진다. 그래서 "(연도)"가 짝으로 동작한다.
// 4. 결과가 비면 폴백: 제목 → 원래 파일명 → 기본 이름.
// 5. 파일명으로 쓸 때의 정리(S6)·길이 제한·폴더 접두사는 부르는 쪽이 한다(3.4).
// 9.2와 다른 점: 보고서 쪽의 "직접 입력한 글자"는 구분자가 아니라 늘 있는 값이었으므로 literal 토큰을 더했다.
// 괄호 모양(wrap)에 legacy 논문 설정의 〈〉(angle)·≪≫(double-angle)를 더했다.
import type { BibItem, ItemType } from '../model/bib-item';
import { formatAuthors } from './authors';

export type FieldKey =
  | 'authors'
  | 'year'
  | 'title'
  | 'journal'
  | 'volumeIssue'
  | 'publisher'
  | 'pages'
  | 'originalFilename'
  | 'department'
  | 'genre'
  | 'doi'
  | 'permitNumber'
  | 'siteName'
  | 'province'
  | 'district'
  | 'submittedDate'
  | 'sequenceNumber'
  | 'attachmentTitle';

export const FIELD_KEYS: readonly FieldKey[] = [
  'authors',
  'year',
  'title',
  'journal',
  'volumeIssue',
  'publisher',
  'pages',
  'originalFilename',
  'department',
  'genre',
  'doi',
  'permitNumber',
  'siteName',
  'province',
  'district',
  'submittedDate',
  'sequenceNumber',
  'attachmentTitle',
];

export type Wrap = 'none' | 'single-corner' | 'double-corner' | 'angle' | 'double-angle' | 'quotes' | 'parens';

export interface FieldOptions {
  /** 초과하면 "외 N명" / "et al." */
  maxAuthors?: number;
  authorForm?: 'full' | 'family';
  /** 저자 구분자 */
  joiner?: string;
  wrap?: Wrap;
  yearForm?: 'yyyy';
  /** 이 글자 수(코드 포인트)까지만 */
  truncate?: number;
}

export type Token =
  | { kind: 'field'; field: FieldKey; options?: FieldOptions }
  | { kind: 'text'; text: string }
  | { kind: 'literal'; text: string }
  | { kind: 'group'; prefix?: string; suffix?: string; tokens: Token[] };

export type TypedTokens = Partial<Record<ItemType, Token[]>> & { default: Token[] };

export interface Template {
  id: string;
  name: string;
  locale: 'ko' | 'en';
  byType: TypedTokens;
  /** 인용문용. 없으면 byType을 쓴다 */
  citation?: TypedTokens;
}

/** 서지 밖에서 오는 값(다운로드의 원래 파일명 등) */
export interface RenderExtras {
  originalFilename?: string;
}

const WRAPS: Record<Exclude<Wrap, 'none'>, [string, string]> = {
  'single-corner': ['「', '」'],
  'double-corner': ['『', '』'],
  angle: ['〈', '〉'],
  'double-angle': ['≪', '≫'],
  quotes: ['“', '”'],
  parens: ['(', ')'],
};

const DOCUMENT_EXTENSION = /\.(?:pdf|hwp|hwpx|doc|docx|zip|epub|djvu|ppt|pptx|xls|xlsx|txt|rtf|odt|xps|tif|tiff)$/i;

function normalize(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPdf(value: string): string {
  return value.replace(/\.pdf$/i, '');
}

function wrapText(text: string, wrap: Wrap | undefined, fallback: Wrap): string {
  const mode = wrap || fallback;
  if (!text || mode === 'none') return text;
  const [open, close] = WRAPS[mode];
  return `${open}${text}${close}`;
}

function truncate(text: string, max: number | undefined): string {
  if (!max || max <= 0) return text;
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') : text;
}

// legacy 논문 엔진의 권호 표기: "권(호)". 권이나 호 하나만 있고 숫자면 "제N호"로 통일한다.
function volumeIssueText(item: BibItem): string {
  const volume = normalize(item.volume);
  const issue = normalize(item.issue);
  if (volume && issue) return `${volume}(${issue})`;
  if (/^\d+$/.test(volume) && !issue) return `제${volume}호`;
  if (/^\d+$/.test(issue) && !volume) return `제${issue}호`;
  return volume || issue || '';
}

/** 필드 하나의 출력값. 빈 문자열이면 출력하지 않는다. */
export function fieldValue(
  item: BibItem,
  field: FieldKey,
  options: FieldOptions = {},
  extras: RenderExtras = {},
  locale: 'ko' | 'en' = 'ko',
): string {
  const isThesis = item.type === 'thesis';
  let value = '';
  switch (field) {
    case 'authors':
      value = formatAuthors(item.author, { ...options, locale });
      break;
    case 'year':
      value = item.issued && item.issued.year ? String(item.issued.year) : '';
      break;
    case 'title': {
      const main = normalize(item.title);
      const sub = normalize(item.subtitle);
      if (main || sub) {
        const text = stripPdf(sub ? `${main}: ${sub}` : main || sub);
        const fallback: Wrap = item.type === 'report' ? 'none' : isThesis ? 'double-corner' : 'single-corner';
        value = wrapText(text, options.wrap, fallback);
      }
      break;
    }
    case 'journal':
      // 학위논문에는 학술지 칸이 없다(legacy와 같다).
      value = isThesis ? '' : wrapText(stripPdf(normalize(item.containerTitle)), options.wrap, 'double-corner');
      break;
    case 'volumeIssue':
      value = isThesis ? '' : volumeIssueText(item);
      break;
    case 'publisher':
      value = normalize(item.publisher);
      break;
    case 'pages': {
      const page = normalize(item.page);
      value = page ? (locale === 'en' ? page : `${page}쪽`) : '';
      break;
    }
    case 'originalFilename':
      value = stripPdf(normalize(extras.originalFilename));
      break;
    case 'doi':
      value = normalize(item.DOI);
      break;
    default:
      value = normalize(item[field]);
  }
  // 보고서 쪽 legacy 엔진은 모든 필드 값에서 문서 확장자를 뗐다.
  if (item.type === 'report') value = value.replace(DOCUMENT_EXTENSION, '');
  if (options.wrap && field !== 'title' && field !== 'journal' && value) value = wrapText(value, options.wrap, 'none');
  return truncate(value, options.truncate);
}

/** legacy 논문 엔진과 같은 문장부호 정리(괄호 안쪽·쉼표 앞 공백, 겹친 쉼표, 끝 쉼표) */
export function compactPunctuation(value: string): string {
  return normalize(value)
    .replace(/\s+([,.)\]}])/g, '$1')
    .replace(/([([{])\s+/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/,\s*$/g, '')
    .replace(/^[,\s]+/g, '')
    .trim();
}

interface Rendered {
  text: string;
  hasValue: boolean;
}

export function renderTokens(
  tokens: readonly Token[],
  item: BibItem,
  extras: RenderExtras = {},
  locale: 'ko' | 'en' = 'ko',
): Rendered {
  let text = '';
  let hasValue = false;
  let pending = '';
  const emit = (value: string) => {
    if (!value) return;
    if (hasValue) text += pending;
    text += value;
    hasValue = true;
    pending = '';
  };
  for (const token of tokens) {
    if (token.kind === 'text') {
      pending = token.text;
    } else if (token.kind === 'literal') {
      emit(normalize(token.text));
    } else if (token.kind === 'field') {
      emit(fieldValue(item, token.field, token.options, extras, locale));
    } else {
      const inner = renderTokens(token.tokens, item, extras, locale);
      if (inner.hasValue) emit(`${token.prefix ?? ''}${inner.text}${token.suffix ?? ''}`);
    }
  }
  return { text, hasValue };
}

function tokensFor(table: TypedTokens | undefined, type: ItemType): Token[] | undefined {
  if (!table) return undefined;
  return table[type] || table.default;
}

/** 폴백 기본 이름 */
export function defaultName(item: BibItem, locale: 'ko' | 'en'): string {
  if (item.type === 'report') return locale === 'en' ? 'report' : '보고서';
  return locale === 'en' ? 'paper' : '논문';
}

/** 폴백 없이 템플릿만 그린다(규칙 1~3). 비면 빈 문자열. */
export function renderTemplateText(
  template: Template,
  item: BibItem,
  extras: RenderExtras = {},
  purpose: 'filename' | 'citation' = 'filename',
): string {
  const tokens =
    (purpose === 'citation' ? tokensFor(template.citation, item.type) : undefined) ||
    tokensFor(template.byType, item.type) ||
    [];
  return compactPunctuation(renderTokens(tokens, item, extras, template.locale).text);
}

/** 템플릿으로 한 줄을 만든다. purpose가 'citation'이면 인용문용 토큰을 먼저 본다. 비면 규칙 4의 폴백. */
export function renderTemplate(
  template: Template,
  item: BibItem,
  extras: RenderExtras = {},
  purpose: 'filename' | 'citation' = 'filename',
): string {
  const rendered = renderTemplateText(template, item, extras, purpose);
  if (rendered) return rendered;
  const title = normalize([item.title, item.subtitle].filter(Boolean).join(': '));
  if (title) return title;
  const original = stripPdf(normalize(extras.originalFilename));
  if (original) return original;
  return defaultName(item, template.locale);
}

/** 템플릿에 이 필드가 있는가(그룹 안까지, 유형별 템플릿 모두) */
export function templateUsesField(template: Template, field: FieldKey): boolean {
  const walk = (tokens: readonly Token[]): boolean =>
    tokens.some((token) =>
      token.kind === 'field' ? token.field === field : token.kind === 'group' ? walk(token.tokens) : false,
    );
  return Object.values(template.byType).some((tokens) => Array.isArray(tokens) && walk(tokens));
}
