// 저자 이름 표기 (PLAN.md 9.2, 3.3). legacy/paper/citation.ts의 joinAuthors를 옮겼다(본문 그대로, 타입만).
// KCI 등이 같은 저자의 한글명과 로마자명을 함께 줄 때("이차원", "Lee ChaWon")만 로마자 중복을 걷어내고,
// 실제 외국인 공동저자("김철수", "John Smith")는 그대로 둔다.
import type { Name } from '../model/bib-item';
import { outputLocale, type OutputLocaleId } from '../locale/output';

const CHOSEONG_INITIALS = [
  /^[gkc]/i,
  /^[kg]/i,
  /^[nrl]/i,
  /^[dt]/i,
  /^[td]/i,
  /^[rln]/i,
  /^m/i,
  /^[bpv]/i,
  /^[pb]/i,
  /^s/i,
  /^s/i,
  /^[aeiouywlrh]/i,
  /^[jcz]/i,
  /^[jc]/i,
  /^[cj]/i,
  /^[kc]/i,
  /^t/i,
  /^[pf]/i,
  /^[hw]/i,
];

const KOREAN_ROMAN_SURNAME =
  /^(?:kim|gim|kym|lee|yi|ri|rhee|park|pak|bak|choi|choe|jung|jeong|chung|joung|kang|gang|cho|jo|yoon|yun|you|jang|chang|lim|im|yim|rim|han|oh|o|seo|suh|shin|sin|kwon|gwon|kwun|hwang|whang|ahn|an|song|ryu|yoo|yu|ryoo|hong|jeon|jun|chun|go|ko|koh|moon|mun|yang|ryang|son|sohn|bae|pae|baek|paek|paik|heo|hur|huh|uh|nam|sim|shim|no|noh|roh|ha|kwak|gwak|sung|seong|cha|joo|ju|woo|wu|koo|gu|ku|min|na|ra|ji|jee|chi|eom|um|uhm|chae|won|cheon|bang|pang|kong|gong|hyun|hyeon|ham|hahm|byun|byeon|pyun|yeom|yum|yeo|yuh|chu|chuh|do|doh|so|soh|seok|suk|seon|sun|seol|sul|ma|gil|kil|yeon|yon|wi|wie|pyo|myung|myeong|ki|gi|ban|pan|wang|keum|geum|ok|ohk|yuk|yook|in|maeng|je|jegal|namgung|hwangbo|seonu|dokgo|sagong)$/i;

function matchesSyllableInitial(hangulChar: string | undefined, token: string | undefined): boolean {
  if (!hangulChar || !token) return false;
  const code = hangulChar.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return false;
  const choseong = Math.floor((code - 0xac00) / 588);
  const pattern = CHOSEONG_INITIALS[choseong];
  return Boolean(pattern && pattern.test(token));
}

// KCI 등 국내 DB가 동일 저자의 한글명과 로마자명을 함께 줄 때("이차원", "Lee ChaWon")만
// 로마자 중복을 걷어내고, 실제 외국인 공동저자("김철수", "John Smith")는 그대로 유지한다.
export function isRomanizedDuplicate(koreanName: string, latinName: string): boolean {
  if (!koreanName || !latinName || !/^[A-Za-z\s.,'-]+$/.test(latinName)) {
    return false;
  }
  const syllables: string[] = Array.from(String(koreanName).replace(/[^\uac00-\ud7a3]/g, ''));
  if (syllables.length < 2 || syllables.length > 4) {
    return false;
  }
  const words = String(latinName).replace(/[.,]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) {
    return false;
  }
  const subTokens = words.flatMap((word) => word.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[-'\s]+/)).filter(Boolean);

  if (subTokens.length === syllables.length) {
    const easternMatch = syllables.every((ch, idx) => matchesSyllableInitial(ch, subTokens[idx]));
    const westernSyllables = syllables.slice(1).concat([syllables[0] as string]);
    const westernMatch = westernSyllables.every((ch, idx) => matchesSyllableInitial(ch, subTokens[idx]));
    if (easternMatch || westernMatch) {
      return true;
    }
  }

  // words는 2개 이상이다(위에서 확인).
  const firstWord = words[0] as string;
  const lastWord = words[words.length - 1] as string;
  if (
    KOREAN_ROMAN_SURNAME.test(firstWord) &&
    matchesSyllableInitial(syllables[0], firstWord) &&
    matchesSyllableInitial(syllables[1], words[1])
  ) {
    return true;
  }
  if (
    KOREAN_ROMAN_SURNAME.test(lastWord) &&
    matchesSyllableInitial(syllables[0], lastWord) &&
    matchesSyllableInitial(syllables[1], firstWord)
  ) {
    return true;
  }
  return false;
}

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
