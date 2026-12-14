// 추출 글자 규칙 (PLAN.md 10.2, 4.4). 페이지 글의 언어(core/extract/page-language)로 고른다.
// - ko(locale/ko/rules): 4.4 전 규칙 그대로. 한글 없는 괄호 지우기, 대등제목 떼기, 한글 이름 고르기·소속 지우기,
//   og:site_name을 학술지로, meta[name=author]를 저자로, 본문의 첫 19xx/20xx를 연도로.
// - generic(그 밖의 언어, 정하지 못한 페이지): 괄호와 등호를 그대로 두고, 저자 칸 하나를 저자 한 명으로 읽는다
//   ("Smith, John"은 "John Smith" 한 명). 사이트 이름(og:site_name)·페이지 작성자(meta[name=author])·본문 숫자는 읽지 않는다.
// 거르기만 하는 규칙(isUsableTitle의 한국어 UI 문구 등)은 두 쪽이 같이 쓴다(core/extract/text).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { koTextRules } from '../locale/ko/rules';
import { detectPageLanguage, isKoreanLanguage } from './page-language';
import { cleanValue, fixTypography, normalizeSpaces, splitTitleText, uniqueValues } from './text';
import type { ExtractInput } from './types';

export interface TextRules {
  id: 'ko' | 'generic';
  /** 학술지·발행기관 이름 정리 */
  cleanName(value: unknown): string;
  /** 제목·부제로 나누기 */
  splitTitle(value: unknown): { titleMain: string; titleSub: string };
  /** 저자 여럿이 든 글 하나를 나눈다 */
  splitAuthors(value: unknown): string[];
  /** 저자 칸 여러 개(citation_author 태그마다, JSON-LD author 배열 …) */
  authorsFromList(values: readonly string[]): string[];
  /** 저자 이름 하나 정리(소속·번호 떼기) */
  cleanAuthorName(value: unknown): string;
  /** 정리 단계에서 학술지 이름에 더 하는 것 */
  normalizeJournalName(value: string): string;
  /** og:site_name을 학술지로 읽는가 */
  siteNameAsJournal: boolean;
  /** meta[name=author]·meta[name=creator]를 저자로 읽는가 */
  metaAuthor: boolean;
  /** 메타 태그에 날짜가 없을 때 본문의 첫 연도를 쓰는가 */
  bodyYear: boolean;
}

const NAME_SUFFIX = /^(?:Jr|Sr|II|III|IV)\.?$/i;

/** "Smith, John" → "John Smith". 쉼표가 하나이고 앞쪽이 한 단어이거나 뒤쪽이 이니셜일 때만(그 밖에는 저자 여럿의 목록일 수 있다). */
function invertFamilyGiven(value: string): string | null {
  const parts = value.split(/\s*,\s*/).filter(Boolean);
  if (parts.length !== 2) return null;
  const [family, given] = parts as [string, string];
  if (NAME_SUFFIX.test(given)) return null;
  // EPrints의 "N P, J."나 "de Silva, A.B."는 성에 공백이 있어도 한 사람이다.
  if (/\s/.test(family) && !/^(?:\p{Lu}\.\s*)+$/u.test(given)) return null;
  return `${given} ${family}`;
}

function genericCleanAuthorName(value: unknown): string {
  const text = cleanValue(String(value || '').replace(/\s*\([^()]*\)/g, ' '))
    .replace(/\s+\d+$/g, '')
    .replace(/\s*\^\{\d+\}\s*$/g, '');
  if (/(?:Copyright|rights\s*reserved)/i.test(text)) return '';
  return cleanValue(text);
}

function genericSplitAuthors(value: unknown): string[] {
  const pieces = fixTypography(value)
    .split(/\s*;\s*|\n|\r|\s+and\s+|\s*&\s*/i)
    .map((piece) => piece.trim())
    .filter(Boolean)
    .flatMap((piece) => {
      const inverted = invertFamilyGiven(piece);
      return inverted ? [inverted] : piece.split(/\s*,\s*/);
    });
  return uniqueValues(pieces.map(genericCleanAuthorName).filter(Boolean));
}

export const genericTextRules: TextRules = {
  id: 'generic',
  cleanName: normalizeSpaces,
  splitTitle: splitTitleText,
  splitAuthors: genericSplitAuthors,
  authorsFromList: (values) => uniqueValues(values.flatMap(genericSplitAuthors)),
  cleanAuthorName: genericCleanAuthorName,
  normalizeJournalName: (value) => value.trim(),
  siteNameAsJournal: false,
  metaAuthor: false,
  bodyYear: false,
};

export function textRulesFor(language: string | undefined): TextRules {
  return isKoreanLanguage(language) ? koTextRules : genericTextRules;
}

/** 추출기 입력의 규칙. 언어가 없으면(추출기를 따로 부를 때) 문서에서 정한다. */
export function textRulesOf(input: Pick<ExtractInput, 'document' | 'language' | 'adapter'>): TextRules {
  return textRulesFor(input.language || input.adapter?.language || detectPageLanguage(input.document));
}
