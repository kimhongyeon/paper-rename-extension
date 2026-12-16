// 한국어 논문 페이지에 함께 적힌 영어 서지(5.7, PLAN.md 11.6의 4). 영어 인용문은 페이지에 있는 영어 정보로만 만든다(사용자
// 결정: 번역·로마자 표기를 모델에 맡기지 않는다). 추출은 한국어 값을 고르면서 영어 병기를 버리므로(대등제목 " = English",
// 이름 뒤 로마자), 버리기 전의 원래 값에서 영어 부분만 따로 담는다. 다운로드 이름에는 쓰지 않는다.
// - titleEn: 제목 값의 " = English" 꼬리, 또는 lang="en"·DC.title.alternative 메타 태그의 영어 제목
// - journalEn: 학술지 값의 " = English" 또는 "(English …)" 꼬리
// - authorsEn: 저자마다의 로마자 이름(저자 목록과 같은 순서, 모르면 ''). "Lee Younghee 이영희"처럼 한 값에 함께 있거나,
//   한국어 저자의 로마자 표기로 보이는 따로 된 저자 값(isRomanizedDuplicate). 이미 로마자인 저자는 그대로.
// 콘텐츠 스크립트에서 돈다: zod·템플릿 엔진을 가져오지 않는다.
import { PAPER_SOURCES } from '../config/sources';
import { isRomanizedDuplicate } from '../locale/ko/romanized';
import { cleanAuthorName } from '../locale/ko/text';
import { cleanValue, qAll, type ParentNodeLike } from './text';

const HANGUL = /[가-힣]/;
/** 로마자가 대부분인 글(제목·이름) */
const LATIN = /^[A-Za-z0-9\s.,:;'"’“”&()?!/-]+$/;

export interface EnglishParallel {
  titleEn?: string;
  journalEn?: string;
  authorsEn?: string[];
}

function metaValues(doc: ParentNodeLike, names: readonly string[], lang?: string): string[] {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return qAll(doc, 'meta[name], meta[property]')
    .filter((el) => wanted.has(String(el.getAttribute('name') || el.getAttribute('property')).toLowerCase()))
    .filter((el) => !lang || /^en\b/i.test(el.getAttribute('lang') || el.getAttribute('xml:lang') || ''))
    .map((el) => cleanValue(el.getAttribute('content')))
    .filter(Boolean);
}

/** "한글 = English" 또는 "한글 (English …)"의 영어 부분. 사이트 이름 꼬리(" | 학회지")는 뗀다 */
export function englishTail(value: string): string {
  const text = cleanValue(value).split(/\s+[|·]\s+/)[0] as string;
  const eq = text.match(/^(.*[가-힣].*?)\s*=\s*([A-Za-z].*)$/);
  if (eq && eq[2] && !HANGUL.test(eq[2]) && LATIN.test(eq[2])) return eq[2].trim();
  const paren = text.match(/^(.*[가-힣].*?)\s*\(([A-Za-z][^()]*)\)\s*$/);
  if (paren && paren[2] && LATIN.test(paren[2]) && paren[2].trim().split(/\s+/).length >= 2) return paren[2].trim();
  return '';
}

function englishTitle(doc: ParentNodeLike, titleMain: string, kci: boolean): string {
  const raw = [
    ...metaValues(doc, ['citation_title', 'dc.title', 'dcterms.title', 'og:title']),
    String((doc as { title?: string }).title ?? ''),
  ];
  for (const value of raw) {
    const tail = englishTail(value);
    if (tail.length >= 8) return tail;
  }
  const alternatives = [
    ...metaValues(doc, ['citation_title', 'dc.title'], 'en'),
    ...metaValues(doc, ['dc.title.alternative', 'dcterms.alternative']),
  ];
  if (kci) {
    for (const el of qAll(doc, '#artiTitle + small.eng')) {
      const title = cleanValue(el.textContent);
      if (/[A-Za-z]/.test(title)) alternatives.push(title);
    }
  }
  return alternatives.find((value) => !HANGUL.test(value) && LATIN.test(value) && value !== titleMain) ?? '';
}

function englishJournal(doc: ParentNodeLike): string {
  for (const value of metaValues(doc, ['citation_journal_title', 'prism.publicationname', 'dc.source'])) {
    const tail = englishTail(value);
    if (tail) return tail;
  }
  return '';
}

/** 저자마다의 로마자 이름. 하나도 모르면 빈 배열 */
function englishAuthors(doc: ParentNodeLike, authors: readonly string[], kci: boolean): string[] {
  const raw = metaValues(doc, ['citation_author', 'dc.creator', 'dcterms.creator']);
  // KCI는 저자 링크 안에 두 이름을 함께 쓰고, 소속 각주는 링크 밖에 둔다.
  const pairs = kci ? qAll(doc, '.author a').map((el) => cleanValue(el.textContent).split(/\s*\/\s*/)) : [];
  const result = authors.map((author) => {
    if (!HANGUL.test(author)) return LATIN.test(author) ? author : '';
    for (const [ko, en, extra] of pairs) {
      if (ko === author && en && extra === undefined && /^[A-Za-z][A-Za-z\s.,’'-]*$/.test(en)) return en;
    }
    for (const value of raw) {
      // 한 값에 함께: "Lee Younghee 이영희", "이영희(Lee, Younghee)"
      if (HANGUL.test(value) && cleanAuthorName(value) === author) {
        const latin = value
          .replace(/\([^)]*[가-힣][^)]*\)/g, ' ')
          .replace(/[가-힣]+/g, ' ')
          .replace(/[()]/g, ' ')
          .replace(/\s+/g, ' ')
          .replace(/^[\s,]+|[\s,]+$/g, '');
        if (latin && LATIN.test(latin) && /[A-Za-z]{2,}/.test(latin) && isRomanizedDuplicate(author, latin))
          return latin;
      }
    }
    // 따로 된 로마자 저자 값
    return raw.find((value) => !HANGUL.test(value) && isRomanizedDuplicate(author, value)) ?? '';
  });
  return result.some((name, i) => name && HANGUL.test(authors[i] as string)) ? result : [];
}

/** 한국어 논문(제목에 한글)일 때만 영어 병기를 찾는다 */
export function englishParallel(
  doc: ParentNodeLike,
  metadata: { source?: string; titleMain?: string; authors?: string[] },
): EnglishParallel {
  const titleMain = String(metadata.titleMain ?? '');
  if (!HANGUL.test(titleMain)) return {};
  const out: EnglishParallel = {};
  const kci = metadata.source === PAPER_SOURCES.KCI;
  const titleEn = englishTitle(doc, titleMain, kci);
  if (titleEn) out.titleEn = titleEn.slice(0, 500);
  const journalEn = englishJournal(doc);
  if (journalEn) out.journalEn = journalEn.slice(0, 300);
  const authorsEn = englishAuthors(doc, metadata.authors ?? [], kci);
  if (authorsEn.length) out.authorsEn = authorsEn.map((name) => name.slice(0, 120));
  return out;
}
