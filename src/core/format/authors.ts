// 저자 이름 표기 (PLAN.md 9.2, 3.3). legacy/paper/citation.ts의 joinAuthors를 옮겼다(본문 그대로, 타입만).
// KCI 등이 같은 저자의 한글명과 로마자명을 함께 줄 때("이차원", "Lee ChaWon")만 로마자 중복을 걷어내고,
// 실제 외국인 공동저자("김철수", "John Smith")는 그대로 둔다.
import type { Name } from '../model/bib-item';
import { outputLocale, type OutputLocaleId } from '../locale/output';

export { isRomanizedDuplicate } from '../locale/ko/romanized';
import { isRomanizedDuplicate } from '../locale/ko/romanized';

export interface AuthorOptions {
  /** 이보다 많으면 첫 저자 + "외 N명"(ko) / "et al."(en). 기본 5 */
  maxAuthors?: number;
  /** 'family'면 성만(literal이면 통째로) */
  authorForm?: 'full' | 'family';
  /** 저자 구분자. 기본 가운뎃점(·) */
  joiner?: string;
  locale?: OutputLocaleId;
}

const MAX_INLINE_AUTHORS = 5;

function normalize(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameText(name: Name, form: 'full' | 'family' = 'full'): string {
  if (name.literal) return normalize(name.literal);
  if (form === 'family') return normalize(name.family || name.given);
  return normalize([name.given, name.family].filter(Boolean).join(' '));
}

/** 저자 목록을 한 줄로. 로마자 중복을 걷어내고 maxAuthors를 넘으면 줄여 쓴다. */
export function formatAuthors(names: Name[] | undefined, options: AuthorOptions = {}): string {
  const values = (names || []).map((name) => nameText(name, options.authorForm)).filter(Boolean);
  const koreanAuthors = values.filter((value) => /[\uac00-\ud7a3]/.test(value));
  const preferred = koreanAuthors.length
    ? values.filter(
        (value) => /[\uac00-\ud7a3]/.test(value) || !koreanAuthors.some((kor) => isRomanizedDuplicate(kor, value)),
      )
    : values;
  const max = options.maxAuthors && options.maxAuthors > 0 ? options.maxAuthors : MAX_INLINE_AUTHORS;
  if (preferred.length > max) {
    return outputLocale(options.locale).authorOverflow(preferred[0] as string, preferred.length);
  }
  return preferred.join(options.joiner ?? outputLocale(options.locale).authorJoiner);
}
