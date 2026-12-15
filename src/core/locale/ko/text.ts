// 한국어 서지 글자 규칙 (PLAN.md 10.2, 4.4). core/extract/ko-text에서 그대로 옮겼다(동작은 같다).
// 한국어 페이지(한국 학술 사이트, 한국어로 쓰인 페이지)에서만 쓴다. 어느 페이지에 쓸지는 core/extract/text-rules가 정한다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { cleanValue, fixTypography, normalizeSpaces, splitTitleText, uniqueValues } from '../../extract/text';

// 원본 /\([^가-힣]*\)/g 를 지우는 것과 같은 결과를 선형 시간에 낸다 (PLAN.md S3).
// [^가-힣]*는 탐욕적이라, '('부터 다음 한글 앞까지의 구간에서 마지막 ')'까지 지운다.
// 그 구간에 ')'가 없으면 구간 안의 다른 '('도 맞을 수 없으므로 구간 끝으로 건너뛴다.
const isHangulSyllable = (ch: string): boolean => ch >= '가' && ch <= '힣';

export function removeNonKoreanParen(value: unknown): string {
  const text = normalizeSpaces(value);
  let output = '';
  let cursor = 0;
  let from = 0;
  for (;;) {
    const open = text.indexOf('(', from);
    if (open < 0) break;
    let end = open + 1;
    let lastClose = -1;
    while (end < text.length && !isHangulSyllable(text.charAt(end))) {
      if (text.charAt(end) === ')') lastClose = end;
      end += 1;
    }
    if (lastClose >= 0) {
      output += text.slice(cursor, open);
      cursor = lastClose + 1;
      from = lastClose + 1;
    } else {
      from = end;
    }
  }
  return output + text.slice(cursor);
}

// 대등제목("한글 제목 = English Parallel Title")만 분리하고 "P = NP", "α = 0.05" 같은 수식 등호는 보존한다.
export function stripParallelTitle(value: unknown): string {
  const text = String(value || '');
  const parallelMatch = text.match(/^(.*?)\s*=\s*(?:The\b|An?\b|[A-Z][a-z]{2,}|[A-Za-z]{2,}\s+[A-Za-z]{2,}).*$/);
  return parallelMatch && parallelMatch[1] && parallelMatch[1].trim() ? parallelMatch[1] : text;
}

const AFFILIATION_WORD =
  /대학교?|대학원|학과|학부|전공|연구소|연구원|연구단|박물관|학회|센터|병원|교수|강사|박사|석사|과정|학예|국립|시립|도립/;

// 원본 /\([^)]*(?:소속어)[^)]*\)/g 를 ' '로 바꾸는 것과 같은 결과를 선형 시간에 낸다 (PLAN.md S3).
// 원본은 '('가 많고 ')'가 없는 입력에서 '('마다 끝까지 훑어 8,000자에 0.4초가 걸렸다.
// - '(' 뒤 첫 ')'까지가 후보다(가운데 '('도 포함). 소속어가 있으면 지우고 ')' 다음부터 이어 찾는다.
// - 없으면 그 사이의 다른 '('에서 시작하는 후보는 이 후보의 꼬리라 역시 소속어가 없다. ')' 다음으로 건너뛴다.
// - 앞에 ')'가 더 없으면 이후 어느 '('도 맞을 수 없다.
export function removeAffiliationParens(text: string): string {
  let output = '';
  let cursor = 0;
  for (;;) {
    const open = text.indexOf('(', cursor);
    if (open < 0) break;
    const close = text.indexOf(')', open + 1);
    if (close < 0) break;
    output += AFFILIATION_WORD.test(text.slice(open + 1, close))
      ? `${text.slice(cursor, open)} `
      : text.slice(cursor, close + 1);
    cursor = close + 1;
  }
  return output + text.slice(cursor);
}

function stripAuthorAffiliations(value: unknown): string {
  return removeNonKoreanParen(removeAffiliationParens(String(value || '')));
}

export function splitAuthors(value: unknown): string[] {
  const robustText = stripAuthorAffiliations(fixTypography(value))
    .replace(/\s+\d+$/g, '')
    .replace(/\s+\d+\s*\uba85/g, '')
    .replace(/\s*\/\s*/g, ';')
    .replace(/\s+and\s+/gi, ';')
    .replace(/[\u00b7\u318d;；]+/g, ';');
  const robustPieces = robustText
    .split(/;|,|\n|\r/)
    .map(cleanAuthorName)
    .filter(Boolean);
  if (robustPieces.length) {
    return uniqueValues(robustPieces);
  }
  // 값이 구분자뿐이면 아래 호환 경로가 구분자 자체를 저자로 돌려줄 수 있다.
  if (!robustText.replace(/[;,\s]/g, '')) return [];
  const text = stripAuthorAffiliations(fixTypography(value))
    .replace(/\s+외\s+\d+\s*명/g, '')
    .replace(/\s*\/\s*/g, ';')
    .replace(/\s+and\s+/gi, ';')
    .replace(/[;；]/g, ';');
  const pieces = text
    .split(/;|ㆍ|·|\n|\r/)
    .map(cleanAuthorName)
    .filter(Boolean);
  if (pieces.length > 1) {
    return uniqueValues(pieces);
  }
  const commaPieces = text
    .split(/\s*,\s*/)
    .map(cleanAuthorName)
    .filter(Boolean);
  return commaPieces.length > 1 ? uniqueValues(commaPieces) : text ? uniqueValues([cleanAuthorName(text)]) : [];
}

export function cleanAuthorName(value: unknown): string {
  let text = stripAuthorAffiliations(cleanValue(value))
    .replace(/\s+\d+$/g, '')
    .replace(/\s*\^\{\d+\}\s*$/g, '');
  if (/(?:Copyright|rights\s*reserved|KERIS|학술연구|대국민\s*서비스)/i.test(text)) {
    return '';
  }
  // 1음절 성·음절이 띄어쓰기된 인명("홍 길동", "장 폴 사르트르")과 다어절 한글 인명("타케우치 칸타")을 보존하면서
  // 뒤에 붙은 로마자 병기·소속 번호("이차원 Lee ChaWon 1")는 걷어낸다.
  const korean = text.match(/[가-힣]+(?:\s*[·ㆍ]\s*[가-힣]+|\s+[가-힣]+){0,3}/);
  if (korean && korean[0].replace(/[^\uac00-\ud7a3]/g, '').length >= 2) {
    text = korean[0];
  }
  return cleanValue(text);
}

/** 대등제목을 뗀 뒤 제목·부제로 나눈다(4.4 전 splitTitle과 같다) */
export function splitTitle(rawValue: unknown): { titleMain: string; titleSub: string } {
  return splitTitleText(stripParallelTitle(rawValue));
}
