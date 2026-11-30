// 페이지에서 읽은 텍스트를 정규식에 넣기 전에 자르는 길이 상한 (PLAN.md S3).
// 페이지는 누구나 만들 수 있으므로, 추출 함수는 상한 안의 입력에 대해서만 시간을 보장한다.

/** 페이지 본문 전체를 훑는 추출(발행기관, PDF 파일명 등)에 넣는 최대 글자 수 */
export const PAGE_TEXT_MAX_CHARS = 200_000;

/** 제목·저자처럼 한 필드에 넣는 최대 글자 수 */
export const FIELD_TEXT_MAX_CHARS = 2_000;

export function capText(value: unknown, max: number): string {
  const text = String(value ?? '');
  return text.length > max ? text.slice(0, max) : text;
}
