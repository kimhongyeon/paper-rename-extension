// 제목·저자·연도 폴백 (PLAN.md 10.1, 4.3): 표준 출처·표 라벨·사이트 DOM이 비운 칸을 페이지의 일반 요소로 채운다.
// legacy metadata의 extractTitle·extractAuthorsBySelector와 본문 연도 폴백을 그대로 옮겼다(동작은 같다).
// 출처 순위가 가장 낮은 축(heuristic)이라 다른 출처가 값을 내면 쓰이지 않는다.
// extractTitle의 사이트별 선택자는 사이트 어댑터의 필드 선택자로 옮겨 갈 것이다(4.6). 본문의 첫 19xx/20xx를 연도로 쓰는 규칙은 4.4에서 한국어 규칙으로만 남겼다.
import {
  cleanValue,
  firstText,
  isUsableTitle,
  metaContent,
  parseYear,
  qAll,
  textOf,
  type ParentNodeLike,
} from '../text';
import { koTextRules } from '../../locale/ko/rules';
import { adapterByLegacySource } from '../../sites/adapter-match';
import type { TextRules } from '../text-rules';

export function extractTitle(
  doc: ParentNodeLike & { title?: string },
  source: string,
  rules: TextRules = koTextRules,
): { titleMain: string; titleSub: string } {
  const sourceTitleSelectors: Record<string, string[]> = {
    RISS: ['#thesisInfoDiv .title', '#thesisInfoDiv h3', '.thesisInfo .title'],
    // KCI는 h3/h2가 사이트 UI 문구(메뉴, 섹션 제목)인 경우가 많아 일반 헤딩 폴백을 쓰지 않는다.
    KCI: ['#artiTitle', '.article-title', "meta[name='citation_title']"],
    KISS: ['.articleTitle', '.title', 'h3', 'h2'],
    DBpia: ['.thesis__tit', '.article-title', '.title', 'h1', 'h2'],
    eArticle: ['.articleTitle', '.title', 'h3', 'h2'],
    '교보 스콜라': ['.article-title', '.title', 'h3', 'h2'],
    KoreaScience: ['.articleTitle', '.title', '.paper-title', 'h1', 'h2'],
    ScienceON: ['.title', '.tit', '.paper-title', 'h1', 'h2'],
    KRM: ['.title', '.tit', '.subject', 'h1', 'h2'],
  };
  // 4.6: 사이트별 선택자는 사이트 어댑터의 titleHints다. 아래 표에는 아직 옮기지 않은 사이트만 남는다.
  const hints = adapterByLegacySource(source)?.spec.titleHints;
  const selectors = (hints || sourceTitleSelectors[source] || []).concat([
    "meta[property='og:title']",
    "meta[name='title']",
    'title',
  ]);
  const metaTitle = metaContent(doc, ["meta[property='og:title']", "meta[name='title']"]);
  // 일반 헤딩(h1~h3)은 사이트 UI 문구일 수 있으므로, 소스 전용 선택자와 메타 태그보다
  // 우선하지 않게 뒤로 미룬다.
  const headingSelectors = selectors.filter((selector) => /^h[1-3]$/.test(selector));
  const scopedSelectors = selectors.filter((selector) => !selector.startsWith('meta') && !/^h[1-3]$/.test(selector));
  const candidates = scopedSelectors
    .map((selector) => firstText(doc, [selector]))
    .concat([metaTitle])
    .concat(headingSelectors.map((selector) => firstText(doc, [selector])))
    .concat([cleanValue(doc && doc.title)])
    .filter(Boolean);
  const title = candidates.find((candidate) => isUsableTitle(candidate)) || '';
  return rules.splitTitle(
    title
      .replace(/\s*[-:]\s*(한국학술지인용색인|Korea Citation Index|한국연구재단)\s*.*$/i, '')
      .replace(/\s*-\s*(RISS|KCI|KISS|DBpia|eArticle|교보문고|스콜라|KoreaScience|ScienceON|KRM).*$/i, ''),
  );
}

export function extractAuthorsBySelector(doc: ParentNodeLike, rules: TextRules = koTextRules): string[] {
  const selectors = ['.author', '.authors', '.writer', '.article-author', '.authorName', "[class*='author']"];
  for (const selector of selectors) {
    const elements = qAll(doc, selector);
    const joined = elements.map(textOf).filter(Boolean).join(';');
    const authors = rules.splitAuthors(joined);
    if (authors.length) {
      return authors;
    }
  }
  return [];
}

/**
 * 본문 연도 폴백. citation_publication_date가 본문의 아무 4자리 숫자보다 먼저다(legacy extractFromDocument의 마지막 단계).
 * 4.4: 본문의 첫 19xx/20xx는 한국어 규칙에서만 쓴다(다른 페이지에서는 저작권 표시·창간 연도를 잡는다).
 */
export function bodyYear(
  doc: ParentNodeLike & { body?: unknown; documentElement?: unknown },
  rules: TextRules = koTextRules,
): string {
  const dateMeta = metaContent(doc, [
    "meta[name='citation_publication_date']",
    "meta[property='citation_publication_date']",
    "meta[name='citation_date']",
  ]);
  const yearFromMeta = dateMeta ? parseYear(dateMeta) : '';
  if (yearFromMeta || !rules.bodyYear) return yearFromMeta;
  return parseYear(textOf(doc.body || doc.documentElement || doc));
}
