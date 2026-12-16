// legacy 코드를 그대로 얼려 둔 것. 4.14: 본문은 그대로 두고 타입만 붙였다.
// 4.6(PLAN.md 10.3) 시작 전의 legacy 사이트 판정을 얼려 둔 기준. 4.6에서 이 함수들을 사이트 어댑터로 바꾸므로, 비교 테스트는
// 살아 있는 legacy 함수가 아니라 이 사본과 견준다(바꾼 뒤에는 살아 있는 함수가 어댑터를 부른다).
// 원본: src/legacy/paper/metadata.ts의 isAcademicMainPage·isAcademicListPage·PATH_SIGNATURES·TITLE_SIGNATURES·
// pathSignatureSource·detectSourceFromDocument·detectSource(4.5 끝, a145793), heuristic/fallback.ts의 extractTitle.
import * as sitePolicy from '../../src/core/sites/site-policy';
import { cleanValue, firstText, isUsableTitle, metaContent, type ParentNodeLike } from '../../src/core/extract/text';
import { splitTitle } from '../../src/core/locale/ko/text';

const constants = { sitePolicy };
type SourceKey =
  | 'RISS'
  | 'KCI'
  | 'KISS'
  | 'DBPIA'
  | 'EARTICLE'
  | 'SCHOLAR'
  | 'KOREASCIENCE'
  | 'SCIENCEON'
  | 'KRM'
  | 'DCOLLECTION'
  | 'SEOUL_HISTORY'
  | 'UNKNOWN';
const SOURCES: Record<SourceKey, string> = {
  RISS: 'RISS',
  KCI: 'KCI',
  KISS: 'KISS',
  DBPIA: 'DBpia',
  EARTICLE: 'eArticle',
  SCHOLAR: '교보 스콜라',
  KOREASCIENCE: 'KoreaScience',
  SCIENCEON: 'ScienceON',
  KRM: 'KRM',
  DCOLLECTION: 'dCollection',
  SEOUL_HISTORY: '서울역사',
  UNKNOWN: 'unknown',
};

function isAcademicMainPage(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(constants.sitePolicy.academicSourceUrl(url));
    const host = parsed.hostname;
    const path = parsed.pathname.toLowerCase();
    if (/riss/i.test(host) && (path === '/' || path === '/index.do')) return true;
    if (/dbpia/i.test(host) && (path === '/' || path === '/index.do')) return true;
    if (/kiss.*kstudy/i.test(host) && (path === '/' || path === '/index' || path === '/index.do')) return true;
    if (/kci\.go\.kr/i.test(host) && (path === '/' || path === '/kciportal/main.kci' || path === '/kciportal/land.kci'))
      return true;
    if (/earticle/i.test(host) && (path === '/' || path === '/index.html')) return true;
    if (/scholar.*kyobobook/i.test(host) && (path === '/' || path === '/main.ink')) return true;
    if (/scienceon/i.test(host) && (path === '/' || path === '/main/mainform.do')) return true;
    if (/scholar\.google/i.test(host) && (path === '/' || path === '/schhp')) return true;
    if (path === '/' || path === '/index.html' || path === '/index.do' || path === '/main.do') {
      return true;
    }
  } catch (_e) {
    // 주소를 해석할 수 없으면 첫 화면이 아닌 것으로 본다.
  }
  return false;
}

function isAcademicListPage(url: string, knownSource?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(constants.sitePolicy.academicSourceUrl(url));
    const host = parsed.hostname;
    const path = parsed.pathname.toLowerCase();
    // 불투명 프록시는 호스트로 사이트를 알 수 없으니 문서 지문으로 알아낸 출처를 쓴다.
    const is = (hostPattern: RegExp, sourceKey: SourceKey) =>
      hostPattern.test(host) || (knownSource && knownSource === SOURCES[sourceKey]);
    if (is(/riss/i, 'RISS') && /\/search\/(?:search|result)/i.test(path)) return true;
    if (is(/dcollection/i, 'DCOLLECTION') && /^\/search(?:\/|$)/i.test(path)) return true;
    // KCI 검색 결과 화면은 페이지 전체 추출이 사이트 문구로 오염되므로
    // 목록 페이지로 간주해 행(row) 단위 파싱만 사용한다.
    // (path는 소문자화된 값이다. 논문 상세는 ciSereArtiView.kci)
    if (
      /(?:searlist|artilist|artisear|ciseresearch)\.kci$/i.test(path) &&
      (/kci\.go\.kr/i.test(host) || /\/kciportal\//.test(path))
    )
      return true;
    if (is(/dbpia/i, 'DBPIA') && /^\/search\//i.test(path)) return true;
    if (/scholar\.google/i.test(host) && /^\/scholar$/i.test(path)) return true;
  } catch (_e) {
    // 주소를 해석할 수 없으면 목록 화면이 아닌 것으로 본다.
  }
  return false;
}

// 학교 프록시 중에는 원래 호스트 이름을 전혀 남기지 않는 곳(불투명 프록시)이 있다.
// 그럴 때는 문서 자체의 흔적(정규 URL, 사이트 이름, 원 사이트로 남은 링크, 고유한 경로)으로
// 어느 학술 DB의 화면인지 알아낸다. URL로 알 수 있으면 이 함수는 쓰이지 않는다.
const PATH_SIGNATURES: [RegExp, SourceKey][] = [
  // 다른 사이트의 흔한 주소와 겹치지 않도록 대소문자와 시작 위치까지 맞춘다.
  // (경로 감싸기 프록시는 /_Lib_Proxy_Url/https://원래주소/... 형태라 시작 위치 대신 경계로 본다.)
  [/(?:^|\/)kciportal\/(?:ci|po|landing)\//, 'KCI'],
  [/(?:^|\/)search\/detail\/DetailView\.do$/, 'RISS'],
  [/(?:^|\/)journal\/articleDetail$/, 'DBPIA'],
  [/(?:^|\/)Detail\/Ar$/, 'KISS'],
  [/(?:^|\/)thesis\/thesis-view\.asp$/, 'KISS'],
  [/(?:^|\/)Article\/A\d{3,}$/, 'EARTICLE'],
  [/(?:^|\/)srch\/selectPORSrchArticle\.do$/, 'SCIENCEON'],
  [/(?:^|\/)article\/JAKO\d{6,}\.page$/, 'KOREASCIENCE'],
  [/(?:^|\/)srch\/srchDetail\/\d{6,}$/, 'DCOLLECTION'],
];
const TITLE_SIGNATURES: [RegExp, SourceKey][] = [
  [/\bRISS\b|학술연구정보서비스/i, 'RISS'],
  [/\bKCI\b|한국학술지\s*인용색인/i, 'KCI'],
  [/\bDBpia\b|누리미디어/i, 'DBPIA'],
  [/\bKISS\b|한국학술정보/i, 'KISS'],
  [/\beArticle\b/i, 'EARTICLE'],
  [/\bScienceON\b/i, 'SCIENCEON'],
  [/\bKoreaScience\b/i, 'KOREASCIENCE'],
  [/\bdCollection\b/i, 'DCOLLECTION'],
  [/교보\s*(?:문고\s*)?스콜라|\bScholar\s*Kyobo/i, 'SCHOLAR'],
  [/\bKRM\b|기초학문자료센터/i, 'KRM'],
];

// 경로만으로 학술 DB 화면임을 알 수 있는 고유한 주소 모양. 불투명 프록시에서 쓴다.
function pathSignatureSource(url: string): string {
  let pathname: string;
  try {
    pathname = new URL(url || '').pathname;
  } catch (_error) {
    return '';
  }
  for (const [pattern, key] of PATH_SIGNATURES) {
    if (pattern.test(pathname) && SOURCES[key]) return SOURCES[key];
  }
  return '';
}

function detectSourceFromDocument(doc: Document | null | undefined, url?: string): string {
  const unknown = SOURCES.UNKNOWN || 'unknown';
  if (!doc || typeof doc.querySelector !== 'function') return unknown;
  const fromUrl = (value: string | null | undefined) => {
    if (!value) return '';
    const source = detectSource(value);
    return source && source !== unknown ? source : '';
  };
  const attr = (selector: string, name: string) => {
    try {
      const element = doc.querySelector(selector);
      return element ? String(element.getAttribute(name) || '') : '';
    } catch (_error) {
      return '';
    }
  };
  const direct =
    fromUrl(attr('link[rel="canonical" i]', 'href')) ||
    fromUrl(attr('meta[property="og:url" i]', 'content')) ||
    fromUrl(attr('meta[name="citation_abstract_html_url" i]', 'content')) ||
    fromUrl(attr('meta[name="citation_pdf_url" i]', 'content'));
  if (direct) return direct;
  const byPath = pathSignatureSource(url || (globalThis.location && globalThis.location.href) || '');
  if (byPath) return byPath;
  const names = [
    doc.title,
    attr('meta[property="og:site_name" i]', 'content'),
    attr('meta[name="application-name" i]', 'content'),
  ].join(' ');
  for (const [pattern, key] of TITLE_SIGNATURES) {
    if (pattern.test(names) && SOURCES[key]) return SOURCES[key];
  }
  // 프록시가 미처 바꾸지 못한 원 사이트 링크(로고, 저작권 안내 등)가 남는 경우가 많다.
  try {
    const nodes = Array.from(
      doc.querySelectorAll("a[href^='http'], link[href^='http'], script[src^='http'], form[action^='http']"),
    ).slice(0, 400);
    for (const node of nodes) {
      const found = fromUrl(node.getAttribute('href') || node.getAttribute('src') || node.getAttribute('action'));
      if (found) return found;
    }
  } catch (_error) {
    // 문서를 훑지 못하면 출처를 모르는 것으로 둔다.
  }
  return unknown;
}

function detectSource(url: string): string {
  let parsed;
  try {
    parsed = new URL(
      constants.sitePolicy.academicSourceUrl(url || (globalThis.location && globalThis.location.href) || ''),
    );
  } catch (_error) {
    return SOURCES.UNKNOWN || 'unknown';
  }
  const host = parsed.hostname;
  if (/riss/i.test(host)) {
    return SOURCES.RISS;
  }
  if (/kci\.go\.kr/i.test(host) && /\/kciportal\//i.test(parsed.pathname)) {
    return SOURCES.KCI;
  }
  if (/kiss.*kstudy/i.test(host)) {
    return SOURCES.KISS;
  }
  if (/dbpia/i.test(host)) {
    return SOURCES.DBPIA;
  }
  if (/earticle/i.test(host)) {
    return SOURCES.EARTICLE;
  }
  if (/scholar.*kyobobook/i.test(host)) {
    return SOURCES.SCHOLAR;
  }
  if (/koreascience/i.test(host)) {
    return SOURCES.KOREASCIENCE;
  }
  if (/scienceon/i.test(host)) {
    return SOURCES.SCIENCEON;
  }
  if (/krm\.or\.kr/i.test(host)) {
    return SOURCES.KRM;
  }
  if (/dcollection/i.test(host) || /dcollection/i.test(parsed.pathname)) {
    return SOURCES.DCOLLECTION;
  }
  if (/history\.seoul\.go\.kr/i.test(host)) {
    return SOURCES.SEOUL_HISTORY;
  }
  return SOURCES.UNKNOWN || 'unknown';
}

function extractTitle(
  doc: ParentNodeLike & { title?: string },
  source: string,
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
  const selectors = (sourceTitleSelectors[source] || []).concat([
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
  return splitTitle(
    title
      .replace(/\s*[-:]\s*(한국학술지인용색인|Korea Citation Index|한국연구재단)\s*.*$/i, '')
      .replace(/\s*-\s*(RISS|KCI|KISS|DBpia|eArticle|교보문고|스콜라|KoreaScience|ScienceON|KRM).*$/i, ''),
  );
}

export const frozen = {
  isAcademicMainPage,
  isAcademicListPage,
  detectSource,
  detectSourceFromDocument,
  extractTitle,
};
