// 입력 글이 한국어인지(PLAN.md 11.4.1, 5.2b). 유니코드 범위로만 본다(내장 언어 감지기는 쓰지 않는다).
// 글자 수가 아니라 낱말 수로 견준다: 한글 한 음절은 로마자 여러 글자만큼의 뜻이라 글자 비율로는 대등제목("한글 = English")이
// 든 국내 논문이 한국어로 잡히지 않았고, 프롬프트의 영어 구분자도 비율을 끌어내렸다.

/** 낱말 중 한글이 든 낱말의 비율이 이 값 이상이면 한국어로 본다 */
export const KOREAN_RATIO = 0.3;
/** 한글 낱말이 이보다 적으면 한국어로 보지 않는다(영어 글 속 한글 이름 하나) */
export const KOREAN_MIN_WORDS = 2;

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/u;
const WORD = /\p{L}+/gu;

export function isKoreanText(text: string): boolean {
  const words = text.match(WORD) ?? [];
  const korean = words.filter((word) => HANGUL.test(word)).length;
  return korean >= KOREAN_MIN_WORDS && korean / words.length >= KOREAN_RATIO;
}
