// 기관명·학술지명 표기 정리(PLAN.md 11.6의 4, 5.7). 한 논문 안의 값 하나를 정리한다(여러 논문 사이의 통일은 하지 않는다,
// 사용자 결정). 규칙은 글자를 **떼기만** 한다(새 글자를 만들지 않는다): 결과는 늘 입력에서 몇 조각을 지운 것이다.
// - 끝의 약칭 괄호: "한국고고학회 (KAS)", "Journal of Archaeological Science (JAS)"
// - 로마자 이름 끝의 지명 괄호: "Elsevier (Amsterdam)"
// - 한글 이름 뒤의 영문 병기: "한국고고학보 = Journal of Korean Archaeology", "한국성곽학보 (Journal of Korean Fortress Studies)"
// - 겹친 공백·끝의 쉼표·마침표
// 법인 표기("(재)", "(사)", "사단법인")는 떼지 않는다(사용자 결정: 평가 정답도 "(재)백제문화재단"처럼 적는다).
// 팝업의 "표기 정리" 단추로만 돈다. 바꿀 값은 미리 보여 주고, 받아들이면 고친 값(user edits)으로 들어가 되돌릴 수 있다.

const HANGUL = /[가-힣]/;
/** 끝의 괄호 하나: 앞부분과 괄호 안 */
const TRAILING_PAREN = /^(.*\S)\s*\(([^()]*)\)\s*$/;
const ABBREVIATION = /^[A-Z][A-Za-z&.-]{1,9}$/;
const PLACE = /^[A-Z][a-z]+(?:[ -][A-Z][a-z]+){0,2}$/;
const LATIN_TEXT = /^[A-Za-z0-9 .,'&:;-]+$/;
const LEGAL = /^\((?:재|사|주|유|합)\)$/;

function tidyOnce(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  // 한글 이름 뒤의 " = English" 병기
  const parallel = text.match(/^(.*[가-힣].*?)\s*=\s*[A-Za-z].*$/);
  if (parallel && parallel[1] && !/[가-힣]/.test(text.slice(parallel[1].length))) return parallel[1].trim();
  const paren = text.match(TRAILING_PAREN);
  if (paren) {
    const [, head = '', inner = ''] = paren;
    const content = inner.trim();
    if (LEGAL.test(`(${content})`)) return text;
    if (ABBREVIATION.test(content) && content === content.toUpperCase()) return head.trim();
    if (HANGUL.test(head) && LATIN_TEXT.test(content) && /[A-Za-z]{2,}/.test(content)) return head.trim();
    if (!HANGUL.test(head) && PLACE.test(content) && LATIN_TEXT.test(head)) return head.trim();
  }
  return text.replace(/[\s,.;]+$/, '');
}

/** 기관명·학술지명 하나를 정리한다. 바꿀 것이 없으면 같은 값(앞뒤 공백만 정리) */
export function tidyInstitution(value: string): string {
  let current = value.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    const next = tidyOnce(current);
    if (next === current || !next) break;
    current = next;
  }
  return current;
}

export interface TidyChange {
  field: 'publisher' | 'journalName';
  before: string;
  after: string;
}

/** 메타데이터에서 정리할 칸과 바뀔 값. 바뀌지 않는 칸은 넣지 않는다 */
export function institutionChanges(metadata: { publisher?: unknown; journalName?: unknown }): TidyChange[] {
  const changes: TidyChange[] = [];
  for (const field of ['publisher', 'journalName'] as const) {
    const before = String(metadata[field] ?? '').trim();
    if (!before) continue;
    const after = tidyInstitution(before);
    if (after && after !== before) changes.push({ field, before, after });
  }
  return changes;
}
