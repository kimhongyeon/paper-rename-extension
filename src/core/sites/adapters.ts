// 내장 사이트 어댑터 (PLAN.md 10.3, 4.5). 도메인·종류·HTTP 예외는 레지스트리(core/sites/registry)의 SITES에서 받는다:
// 도메인 목록을 두 벌 두면 manifest(호스트 권한)와 어긋난다. 여기에는 사이트별 규칙만 적는다.
// 4.5에서는 언어·legacy 출처 이름·사이트 알아보기(match)만 옮겼다. 화면 종류·필드·표 라벨·다운로드 규칙은 4.6~4.7에서
// legacy 코드에서 사이트 하나씩 옮긴다.
// 순서는 legacy detectSource의 호스트 검사 순서와 같다(앞의 것이 먼저 맞는다).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import type { SiteAdapter } from './adapter';
import { buildAdapter, type CompiledAdapter } from './adapter-compile';
import { SITES } from './registry';

type AdapterDetails = Omit<SiteAdapter, 'id' | 'kind' | 'domains'>;

const cs = (re: string) => ({ re, flags: '' });

/** legacy detectSource·PATH_SIGNATURES·TITLE_SIGNATURES에서 옮겼다(metadata.ts). */
const DETAILS: ReadonlyArray<readonly [string, AdapterDetails]> = [
  [
    'riss',
    {
      language: 'ko',
      legacySource: 'RISS',
      match: {
        urls: [{ host: 'riss' }],
        paths: [cs('(?:^|/)search/detail/DetailView\\.do$')],
        titles: ['\\bRISS\\b|학술연구정보서비스'],
      },
      pages: { main: [{ pathIs: ['/', '/index.do'] }], list: [{ path: '/search/(?:search|result)' }] },
      titleHints: ['#thesisInfoDiv .title', '#thesisInfoDiv h3', '.thesisInfo .title'],
    },
  ],
  [
    'kci',
    {
      language: 'ko',
      legacySource: 'KCI',
      match: {
        urls: [{ host: 'kci\\.go\\.kr', path: '/kciportal/' }],
        paths: [cs('(?:^|/)kciportal/(?:ci|po|landing)/')],
        titles: ['\\bKCI\\b|한국학술지\\s*인용색인'],
      },
      pages: {
        main: [{ pathIs: ['/', '/kciportal/main.kci', '/kciportal/land.kci'] }],
        list: [{ path: '(?:searlist|artilist|artisear|ciseresearch)\\.kci$' }],
      },
      titleHints: ['#artiTitle', '.article-title'],
      modules: ['kci-dom', 'kci-citation'],
    },
  ],
  [
    'kiss',
    {
      language: 'ko',
      legacySource: 'KISS',
      match: {
        urls: [{ host: 'kiss.*kstudy' }],
        paths: [cs('(?:^|/)Detail/Ar$'), cs('(?:^|/)thesis/thesis-view\\.asp$')],
        titles: ['\\bKISS\\b|한국학술정보'],
      },
      pages: { main: [{ pathIs: ['/', '/index', '/index.do'] }] },
      titleHints: ['.articleTitle', '.title', 'h3', 'h2'],
    },
  ],
  [
    'dbpia',
    {
      language: 'ko',
      legacySource: 'DBpia',
      match: {
        urls: [{ host: 'dbpia' }],
        paths: [cs('(?:^|/)journal/articleDetail$')],
        titles: ['\\bDBpia\\b|누리미디어'],
      },
      pages: { main: [{ pathIs: ['/', '/index.do'] }], list: [{ path: '^/search/' }] },
      // DBpia의 기관 선택 폼·메타 데이터 안내 표보다 논문에 명시된 학회명을 우선한다.
      fields: {
        publisher: [
          { selector: 'meta[name="citation_publisher"]', attr: 'content' },
          { selector: 'meta[name="publisher"]', attr: 'content' },
        ],
      },
      titleHints: ['.thesis__tit', '.article-title', '.title', 'h1', 'h2'],
    },
  ],
  [
    'earticle',
    {
      language: 'ko',
      legacySource: 'eArticle',
      match: { urls: [{ host: 'earticle' }], paths: [cs('(?:^|/)Article/A\\d{3,}$')], titles: ['\\beArticle\\b'] },
      pages: { main: [{ pathIs: ['/', '/index.html'] }] },
      titleHints: ['.articleTitle', '.title', 'h3', 'h2'],
    },
  ],
  [
    'kyobo-scholar',
    {
      language: 'ko',
      legacySource: '교보 스콜라',
      match: { urls: [{ host: 'scholar.*kyobobook' }], titles: ['교보\\s*(?:문고\\s*)?스콜라|\\bScholar\\s*Kyobo'] },
      pages: { main: [{ pathIs: ['/', '/main.ink'] }] },
      titleHints: ['.article-title', '.title', 'h3', 'h2'],
    },
  ],
  [
    'koreascience',
    {
      language: 'ko',
      legacySource: 'KoreaScience',
      match: {
        urls: [{ host: 'koreascience' }],
        paths: [cs('(?:^|/)article/JAKO\\d{6,}\\.page$')],
        titles: ['\\bKoreaScience\\b'],
      },
      titleHints: ['.articleTitle', '.title', '.paper-title', 'h1', 'h2'],
    },
  ],
  [
    'scienceon',
    {
      language: 'ko',
      legacySource: 'ScienceON',
      match: {
        urls: [{ host: 'scienceon' }],
        paths: [cs('(?:^|/)srch/selectPORSrchArticle\\.do$')],
        titles: ['\\bScienceON\\b'],
      },
      pages: { main: [{ pathIs: ['/', '/main/mainform.do'] }] },
      titleHints: ['.title', '.tit', '.paper-title', 'h1', 'h2'],
    },
  ],
  [
    'krm',
    {
      language: 'ko',
      legacySource: 'KRM',
      match: { urls: [{ host: 'krm\\.or\\.kr' }], titles: ['\\bKRM\\b|기초학문자료센터'] },
      titleHints: ['.title', '.tit', '.subject', 'h1', 'h2'],
    },
  ],
  [
    'dcollection',
    {
      language: 'ko',
      legacySource: 'dCollection',
      match: {
        urls: [{ host: 'dcollection' }, { path: 'dcollection' }],
        paths: [cs('(?:^|/)srch/srchDetail/\\d{6,}$')],
        titles: ['\\bdCollection\\b'],
      },
      pages: { list: [{ path: '^/search(?:/|$)' }] },
      modules: ['dcollection-dom'],
    },
  ],
  [
    'seoul-history',
    {
      language: 'ko',
      legacySource: '서울역사',
      match: { urls: [{ host: 'history\\.seoul\\.go\\.kr' }] },
      defaults: { publisher: '서울역사편찬원' },
    },
  ],
  ['nanet', { language: 'ko' }],
  ['nl', { language: 'ko' }],
  // 구글 스칼라는 결과가 여러 언어라 언어를 정하지 않는다(문서로 판정, 4.8).
  [
    'google-scholar',
    {
      match: { urls: [{ host: 'scholar\\.google' }] },
      pages: { main: [{ pathIs: ['/', '/schhp'] }], list: [{ path: '^/scholar$' }] },
      // 결과 한 줄 단위로 읽는다(4.8). 선택자는 legacy 콘텐츠 스크립트·parseScholarResultRow와 같다.
      listRow: { row: '.gs_r, .gs_scl, .gs_or', title: '.gs_rt, h3', byline: '.gs_a' },
      modules: ['scholar-row'],
    },
  ],
  // 리서치게이트(4.9, 실제 화면 V12). 메타 태그가 og:title "(PDF) 제목"과 citation_pdf_url뿐이라 화면 머리에서 읽는다.
  // 언어는 정하지 않는다(문서의 lang으로). 저자는 읽지 않는다: 화면은 첫 저자와 끝 저자만 보이는데("Show all N authors"),
  // 일부라도 채우면 DOI로 Crossref가 빈 칸을 채울 때 전체 저자를 받지 못한다. 권·호도 Crossref에 맡긴다.
  // 상세 화면(/publication/<번호>)만 논문 화면이다: 프로필·검색·학술지 화면에는 다른 논문들의 다운로드 링크가 늘어선다.
  // 머리의 클래스(content-page-header, nova-legacy-*)는 디자인 시스템 이름이라 바뀌기 쉽다.
  [
    'researchgate',
    {
      match: { urls: [{ host: 'researchgate\\.net' }] },
      pages: { detail: [{ path: '^/publication/\\d+' }] },
      // 4.9: 논문 번호는 경로에 있다(…/publication/<번호>_<제목>/links/<해시>/파일.pdf, 상세 화면도 같은 번호). 상대 주소가 풀리면
      // /publication/journal/…/publication/<번호>_처럼 앞에 숫자가 아닌 /publication/이 붙기도 해서 숫자를 요구한다. 대소문자를 가린다.
      download: { idPath: { re: '/publication/(\\d+)(?:_|/|$)' } },
      fields: {
        title: [{ selector: 'meta[property="og:title"]', attr: 'content', strip: ['^\\(PDF\\)\\s*'] }],
        DOI: [
          {
            selector: '.content-page-header a[href*="doi.org/10."]',
            attr: 'href',
            pattern: 'doi\\.org/(10\\.\\d{4,9}/[^?#\\s]+)',
          },
        ],
        containerTitle: [{ selector: '.content-page-header a[href*="journal/"]' }],
        year: [{ selector: '.content-page-header li', pattern: '\\b((?:19|20)\\d{2})\\b' }],
      },
    },
  ],
  // 아카데미아(4.10, 실제 화면 V13). 서지 메타 태그가 없어 화면에서 읽는다: 제목 h1, 머리의 "연도, 학술지" 줄,
  // "Paper details"의 DOI 글자. 머리의 이름은 올린 사람이라(논문의 첫 저자가 아닐 수 있다) 저자로 읽지 않는다(DOI로 Crossref가 채운다).
  // 논문 화면은 www.academia.edu/<번호>/<제목>뿐이다: 대학 하위 도메인(<학교>.academia.edu)은 사람 프로필이고 다른 논문들의
  // 첨부 링크가 늘어선다. 클래스는 해시가 붙은 CSS 모듈 이름이라 앞부분(HeroCenteredHeader)으로만 고른다.
  [
    'academia',
    {
      match: { urls: [{ host: 'academia\\.edu' }] },
      pages: { detail: [{ host: '^www\\.academia\\.edu$', path: '^/\\d+(?:/|$)' }] },
      fields: {
        title: [{ selector: '[class*="HeroCenteredHeader"] h1' }, { selector: 'h1' }],
        year: [{ selector: '[class*="HeroCenteredHeader"] bdi', all: true, pattern: '(?:^|;)\\s*((?:19|20)\\d{2}),' }],
        containerTitle: [
          {
            selector: '[class*="HeroCenteredHeader"] bdi',
            all: true,
            pattern: '(?:^|;)\\s*(?:19|20)\\d{2},\\s*([^;]+)',
          },
        ],
        DOI: [{ selector: 'p', all: true, pattern: 'DOI:\\s*(10\\.\\d{4,9}/[^\\s;]+)' }],
      },
    },
  ],
  // 국가유산(보고서). legacySource는 report-content의 출처 이름(4.7 전 sourceName). nihc·gogung은 콘텐츠 스크립트가 없어
  // 이름이 없다. 문화유산 포털은 국가유산청(khs.go.kr)과 PDF 서버(heritage-files)까지 'heritage'다.
  [
    'heritage',
    {
      language: 'ko',
      legacySource: 'heritage',
      download: {
        // legacy parseDownloadControl의 첫 판정. 문화유산 포털의 관리 시스템 함수라 호스트를 가리지 않는다(국가유산청도 쓴다).
        controls: [
          {
            call: 'fn_getDownLode',
            attrs: { url: 'data-url', filename: 'data-filename', sequence: 'data-info' },
            args: { url: 0 },
            filenameFrom: ['url'],
            anyHost: true,
          },
        ],
      },
    },
  ],
  [
    'nrich',
    {
      language: 'ko',
      legacySource: 'nrich',
      download: {
        // 원문 다운로드(fnOriFileDownload)가 바로보기(fnFileDownload)보다 앞선다(legacy와 같다). 파일 이름은 title 속성의
        // "[이름.pdf]", 없으면 컨트롤을 담은 li의 글자에서 PDF 이름.
        controls: [
          {
            call: 'fnOriFileDownload',
            args: { url: 0, fileIdx: 1, menuIdx: 2 },
            filenameFrom: ['title', 'row'],
            anyHost: true,
          },
          {
            call: 'fnFileDownload',
            args: { url: 0, fileIdx: 1, menuIdx: 2 },
            filenameFrom: ['title', 'row'],
            anyHost: true,
          },
        ],
      },
    },
  ],
  ['nihc', { language: 'ko' }],
  ['gogung', { language: 'ko' }],
  [
    'khs',
    {
      language: 'ko',
      legacySource: 'heritage',
      download: {
        // 국가유산 디지털 서비스는 함수 이름이 아니라 "선택된 자료 다운로드" 같은 글자 버튼을 쓴다(legacy 글자 완화 판정).
        // 국가유산청 전체가 아니라 digital 호스트에서만, "마이 Box 담기" 같은 개인 메뉴는 뺀다.
        relaxedText: true,
        controls: [
          {
            selector: 'a, button, input',
            text: '다운로드',
            notText: '마이',
            kind: 'digital-heritage',
            hosts: ['digital.khs.go.kr'],
          },
        ],
      },
    },
  ],
  // 첨부 파일 목록은 RAON 업로더 스크립트에서 읽고(raon-uploader), 여러 파일 다운로드는 하나씩 차례로 받는다(eminwon-queue).
  ['e-minwon', { language: 'ko', legacySource: 'e-minwon', modules: ['raon-uploader', 'eminwon-queue'] }],
  [
    'cihc',
    {
      language: 'ko',
      legacySource: 'cihc',
      // 기관 이름은 표·본문에서 못 찾았을 때만 쓴다(legacy는 컨트롤 값의 agency로 넘겨 마지막 후보로 썼다).
      defaults: { publisher: '충남역사문화연구원' },
      download: {
        // "선택된 자료 다운로드" 같은 글자 버튼(legacy 글자 완화 판정)
        relaxedText: true,
        controls: [{ selector: 'a, button, input', text: '다운로드', notText: '마이' }],
      },
    },
  ],
  [
    'iha',
    {
      language: 'ko',
      legacySource: 'iha',
      download: {
        // 무형유산지식새김: "다운로드" 글자 버튼, 그리고 글자 없는 목차 파일 링크(getDownloadDataFile). "마이" 메뉴는 뺀다.
        relaxedText: true,
        controls: [
          { selector: 'a, button, input', text: '다운로드', notText: '마이' },
          { selector: 'a, button, input', call: 'getDownloadDataFile', notText: '마이' },
        ],
      },
    },
  ],
  ['heritage-files', { legacySource: 'heritage' }],
];

/** 레지스트리 항목 + 사이트별 규칙. DETAILS의 순서대로, DETAILS에 없는 레지스트리 항목은 뒤에 붙인다. */
export const BUILTIN_ADAPTERS: readonly SiteAdapter[] = (() => {
  const details = new Map(DETAILS);
  const ordered = [
    ...DETAILS.map(([id]) => SITES.find((site) => site.id === id)).filter((site) => site !== undefined),
    ...SITES.filter((site) => !details.has(site.id)),
  ];
  return ordered.map((site) => ({
    id: site.id,
    kind: site.kind,
    domains: [...site.domains],
    ...(details.get(site.id) ?? {}),
  }));
})();

/** DETAILS에 있지만 레지스트리에 없는 id(테스트가 비어 있음을 확인한다) */
export const UNKNOWN_DETAIL_IDS = DETAILS.map(([id]) => id).filter((id) => !SITES.some((site) => site.id === id));

let compiled: CompiledAdapter[] | null = null;

/** 컴파일한 내장 어댑터. 검사는 테스트(tests/unit/sites/adapter-match)가 한다: 콘텐츠 스크립트에 검사 문구를 싣지 않는다. */
export function builtinAdapters(): readonly CompiledAdapter[] {
  if (!compiled) compiled = BUILTIN_ADAPTERS.map(buildAdapter);
  return compiled;
}
