// 자료 유형(PLAN.md 12.4 4번, 6.6): 폴더 정리의 규칙 분류(`논문`·`학위논문`·`보고서` 폴더)가 쓴다.
// 서지 칸(PaperFields)과 따로 둔다: 파일 이름 양식(학위논문용 양식 등)은 지금처럼 서지 칸으로만 정한다(6.5 이름이 바뀌지 않는다).
// Crossref의 type이나 모델(pdf-bib·ocr-bib)의 답에서 온다. 모델의 답은 글과 대조할 수 없다(미리보기에 출처를 보인다).
export const DOC_KINDS = ['article', 'thesis', 'report', 'book', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const isDocKind = (value: unknown): value is DocKind =>
  typeof value === 'string' && (DOC_KINDS as readonly string[]).includes(value);

/** Crossref work type(https://api.crossref.org/types) → 자료 유형. 모르는 값은 other */
export function docKindFromCrossref(type: unknown): DocKind | undefined {
  if (typeof type !== 'string' || !type) return undefined;
  if (['journal-article', 'proceedings-article', 'posted-content', 'peer-review'].includes(type)) return 'article';
  if (type === 'dissertation') return 'thesis';
  if (type === 'report' || type === 'report-component' || type === 'report-series') return 'report';
  if (/^(book|monograph|edited-book|reference-book)/.test(type)) return 'book';
  return 'other';
}
