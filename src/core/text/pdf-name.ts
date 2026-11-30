// 텍스트에서 "어떤이름.pdf"를 찾는다. 원본은 /([^금지문자]+?\.pdf)\b/i 였는데,
// ".pdf"가 없는 긴 텍스트에서 시작 위치마다 끝까지 훑어 입력 길이의 제곱만큼 걸렸다 (PLAN.md S3).
// 여기서는 ".pdf" 위치를 먼저 찾고 거기서 거꾸로 이름의 시작을 찾아 같은 결과를 선형 시간에 낸다.
//
// 원본 정규식과 같은 결과인 이유:
// - 정규식은 가장 왼쪽 시작점부터 시도하고, 금지 문자를 만나면 그 시작점은 실패한다.
//   그래서 시작점은 ".pdf"를 품은 첫 '금지 문자 없는 구간'의 맨 앞이다.
// - 게으른 +? 이므로 끝은 그 구간에서 시작점 뒤 첫 ".pdf\b"다. ".pdf" 앞에 한 글자 이상 있어야 한다.

const PDF_SUFFIX = /\.pdf\b/gi;

export function findPdfName(text: string, isForbidden: (ch: string) => boolean): string {
  PDF_SUFFIX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PDF_SUFFIX.exec(text))) {
    let start = match.index;
    while (start > 0 && !isForbidden(text.charAt(start - 1))) start -= 1;
    if (start < match.index) return text.slice(start, match.index + 4);
  }
  return '';
}

/** 파일 이름에 쓸 수 없는 문자(\ / : * ? " < > |)와 줄바꿈 */
export const isFilenameForbidden = (ch: string): boolean => '\\/:*?"<>|\r\n'.includes(ch);

/** 줄바꿈만 금지 */
export const isLineBreak = (ch: string): boolean => ch === '\r' || ch === '\n';
