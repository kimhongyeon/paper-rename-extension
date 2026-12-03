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

/**
 * 파일명 한 조각의 UTF-8 바이트 상한(4.14에 legacy constants에서 옮김).
 * macOS(APFS)와 리눅스(ext4/btrfs/xfs)는 파일명 한 조각을 255바이트로 제한한다. 한글은 3바이트라 문자 수만 세면
 * 180자 = 540바이트로 한도를 넘는다. Windows(NTFS)는 255 UTF-16 단위라 문자 수 제한이 먼저 걸린다.
 * 235는 크롬이 중복 시 붙이는 " (12)" 접미사 여유를 남긴 값이다.
 */
export const MAX_FILENAME_BYTES = 235;

/** 다운로드 진단 기록을 남기는 최대 개수(개발용, 기본 꺼짐) */
export const MAX_DOWNLOAD_DIAGNOSTICS = 20;
