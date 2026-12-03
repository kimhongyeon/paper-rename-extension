// 공통 서지 모델 (PLAN.md 9.1, 3.1). 이름은 CSL-JSON을 따른다.
// 논문과 보고서가 같은 모델을 쓴다. 파일명·인용문·BibTeX/RIS는 3.4부터 이 모델에서 만든다.

export type ItemType =
  'article-journal' | 'thesis' | 'report' | 'book' | 'chapter' | 'paper-conference' | 'webpage' | 'unknown';

export const ITEM_TYPES: readonly ItemType[] = [
  'article-journal',
  'thesis',
  'report',
  'book',
  'chapter',
  'paper-conference',
  'webpage',
  'unknown',
];

/** 사람 이름. 한국 이름처럼 성·이름을 나누지 않는 이름은 literal에 통째로 둔다. */
export interface Name {
  family?: string;
  given?: string;
  literal?: string;
}

export interface IssuedDate {
  year?: number;
  month?: number;
  day?: number;
}

export interface BibItem {
  type: ItemType;
  /** 본제목 */
  title?: string;
  /** 부제(CSL에는 없지만 파일명에 필요해 둔다) */
  subtitle?: string;
  author?: Name[];
  issued?: IssuedDate;
  /** 학술지명 */
  containerTitle?: string;
  volume?: string;
  issue?: string;
  /** "15-42" 또는 "15" */
  page?: string;
  /** 발행기관·조사기관(학위논문은 수여 기관) */
  publisher?: string;
  DOI?: string;
  URL?: string;
  language?: string;
  // 학위논문
  /** "석사학위논문" 등 */
  genre?: string;
  department?: string;
  // 보고서 확장 필드
  permitNumber?: string;
  siteName?: string;
  province?: string;
  district?: string;
  /** 제출일(보고서). 9.2의 템플릿 필드 submittedDate가 쓴다 */
  submittedDate?: string;
  sequenceNumber?: string;
  attachmentTitle?: string;
}

/** 필드 값이 어디서 왔는가 */
export type FieldSource =
  | 'bibtex'
  | 'ris'
  | 'site-adapter'
  | 'highwire'
  | 'dublin-core'
  | 'json-ld'
  | 'coins'
  | 'opengraph'
  | 'table-label'
  | 'user-adapter'
  | 'heuristic'
  | 'crossref'
  | 'llm'
  | 'user';

export const FIELD_SOURCES: readonly FieldSource[] = [
  'bibtex',
  'ris',
  'site-adapter',
  'highwire',
  'dublin-core',
  'json-ld',
  'coins',
  'opengraph',
  'table-label',
  'user-adapter',
  'heuristic',
  'crossref',
  'llm',
  'user',
];

/** 출처와 확신도(0~1)가 붙은 값 */
export interface Sourced<T> {
  value: T;
  source: FieldSource;
  confidence: number;
}

export type SourcedBibItem = { [K in keyof BibItem]?: Sourced<NonNullable<BibItem[K]>> };

/** 비어 있는 값인가(빈 문자열, 빈 배열, 빈 객체, undefined) */
export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value as object).every(isEmptyValue);
  return false;
}

/** BibItem의 비어 있지 않은 필드에 같은 출처·확신도를 붙인다. */
export function toSourced(item: BibItem, source: FieldSource, confidence: number): SourcedBibItem {
  const result: SourcedBibItem = {};
  const clamped = Math.max(0, Math.min(1, confidence));
  for (const [key, value] of Object.entries(item) as Array<[keyof BibItem, BibItem[keyof BibItem]]>) {
    if (isEmptyValue(value)) continue;
    (result as Record<string, Sourced<unknown>>)[key] = { value, source, confidence: clamped };
  }
  return result;
}

/** 출처 정보를 떼고 값만 남긴다. type이 없으면 'unknown'. */
export function fromSourced(item: SourcedBibItem): BibItem {
  const result: Record<string, unknown> = {};
  for (const [key, sourced] of Object.entries(item)) {
    if (sourced) result[key] = (sourced as Sourced<unknown>).value;
  }
  if (!result.type) result.type = 'unknown';
  return result as unknown as BibItem;
}
