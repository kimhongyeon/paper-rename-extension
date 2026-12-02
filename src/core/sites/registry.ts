// 확장이 기본으로 인식하는 사이트 목록. 호스트 판정은 이 목록과의 정확한 비교로만 한다(PLAN.md S1).
// 도메인 d는 호스트가 d와 같거나 `.d`로 끝날 때 해당한다.
// 등록 사이트는 HTTPS 주소만 해당한다(PLAN.md S5). HTTP로만 열리고 HTTPS로 넘겨 주지 않는 호스트는
// `httpHosts`에 정확한 호스트로 따로 적는다(하위 도메인은 포함하지 않는다).
// 1.0.0 기본 등록 범위는 PLAN.md 2.2절에 확정돼 있다. 목록에 없는 사이트는 사용자가 허용해야 한다.

export type SiteKind = 'paper' | 'report';

export interface SiteEntry {
  id: string;
  kind: SiteKind;
  domains: readonly string[];
  /**
   * HTTP로도 받아 주는 정확한 호스트. 2026-11-30에 확인한 것만 적는다(PLAN.md V6):
   * HTTP 주소가 HTTPS로 넘겨 주지 않고(리디렉션 없음, HSTS 없음) 그대로 페이지를 내준다.
   */
  httpHosts?: readonly string[];
  /**
   * 콘텐츠 스크립트를 돌릴 페이지가 있는가(기본 true). false면 판정(양보·다운로드 주소 인식)에만 쓰고
   * manifest의 콘텐츠 스크립트·호스트 권한에는 넣지 않는다(설치 경고를 늘리지 않는다, PLAN.md S8.1).
   */
  pages?: boolean;
}

/** 구글 스칼라 국가별 도메인. `scholar.google.<아무 문자열>` 패턴은 쓰지 않는다. */
const GOOGLE_SCHOLAR_DOMAINS = [
  'com',
  'co.kr',
  'co.jp',
  'com.hk',
  'com.tw',
  'com.sg',
  'co.in',
  'com.au',
  'co.nz',
  'ca',
  'co.uk',
  'de',
  'fr',
  'es',
  'it',
  'nl',
  'be',
  'ch',
  'at',
  'se',
  'pl',
  'ru',
  'com.br',
  'com.mx',
].map((tld) => `scholar.google.${tld}`);

export const SITES: readonly SiteEntry[] = [
  // 국내 학술 DB (원본 site-policy.js의 ACADEMIC 정규식에서 옮김)
  { id: 'riss', kind: 'paper', domains: ['riss.kr'], httpHosts: ['www.riss.kr', 'riss.kr'] },
  { id: 'dbpia', kind: 'paper', domains: ['dbpia.co.kr', 'dbpia.com'] },
  { id: 'kiss', kind: 'paper', domains: ['kiss.kstudy.com'] },
  { id: 'kci', kind: 'paper', domains: ['kci.go.kr'] },
  { id: 'earticle', kind: 'paper', domains: ['earticle.net'] },
  { id: 'kyobo-scholar', kind: 'paper', domains: ['scholar.kyobobook.co.kr'] },
  { id: 'koreascience', kind: 'paper', domains: ['koreascience.or.kr', 'koreascience.kr'] },
  { id: 'scienceon', kind: 'paper', domains: ['scienceon.kisti.re.kr'] },
  { id: 'krm', kind: 'paper', domains: ['krm.or.kr'] },
  { id: 'nanet', kind: 'paper', domains: ['nanet.go.kr'] },
  { id: 'nl', kind: 'paper', domains: ['nl.go.kr'] },
  { id: 'seoul-history', kind: 'paper', domains: ['history.seoul.go.kr'] },
  // 대학별 dCollection(dcollection.<대학>.ac.kr)은 기본 등록하지 않는다(사용자 허용, PLAN.md 2.2절).
  { id: 'dcollection', kind: 'paper', domains: ['dcollection.net'] },
  { id: 'google-scholar', kind: 'paper', domains: GOOGLE_SCHOLAR_DOMAINS },
  // 해외 학술 사이트(PLAN.md 2.2·10.4). 리서치게이트는 4.9, 아카데미아는 4.10에서 등록했다.
  { id: 'researchgate', kind: 'paper', domains: ['researchgate.net'] },
  { id: 'academia', kind: 'paper', domains: ['academia.edu'] },
  // 헤리포(4.10b). 도메인만 등록한다: 헤리포 쪽에 표준 메타 태그(citation_*·JSON-LD)가 생기면 범용 추출기가 읽는다(4.10c).
  // 전용 규칙을 두지 않는다. 출시 뒤에 필수 호스트 권한을 늘리면 기존 사용자에게 재승인 창이 뜨므로 1.0.0에 미리 넣는다.
  { id: 'heripo', kind: 'paper', domains: ['heripo.app'] },
  // 국가유산 (원본 REPORT 정규식에서 옮김. nihc·gogung·nch는 콘텐츠 스크립트가 없었지만 논문 쪽이 손을 떼는 대상이다)
  { id: 'heritage', kind: 'report', domains: ['heritage.go.kr'] },
  { id: 'nrich', kind: 'report', domains: ['nrich.go.kr'], httpHosts: ['portal.nrich.go.kr'] },
  // nihc·gogung: 원본 보고서 확장에 콘텐츠 스크립트가 없었다. 논문 쪽이 손을 떼는 대상으로만 쓴다.
  { id: 'nihc', kind: 'report', domains: ['nihc.go.kr'], pages: false },
  { id: 'gogung', kind: 'report', domains: ['gogung.go.kr'], pages: false },
  { id: 'khs', kind: 'report', domains: ['khs.go.kr'] },
  // cha.go.kr(문화재청 시절 주소)와 nch.go.kr은 2026-11-30에 DNS 레코드가 없어 뺐다. 국가유산청은 khs.go.kr이다.
  { id: 'e-minwon', kind: 'report', domains: ['e-minwon.go.kr'] },
  { id: 'cihc', kind: 'report', domains: ['cihc.or.kr'] },
  { id: 'iha', kind: 'report', domains: ['iha.go.kr'] },
  // 국가유산청 보고서 PDF 파일 서버. 문화유산 페이지의 다운로드 링크가 `http://116.67.83.213/NEW_PDF/…`를 가리킨다.
  // 2026-11-30 확인: HTTP로 실제 PDF를 내주고(200), HTTPS는 응답하지 않으며, 웹 페이지는 없다(다른 경로는 500).
  // 그래서 HTTP 다운로드 주소로만 인식하고, 콘텐츠 스크립트를 돌릴 프레임으로는 보지 않는다(report-frame.ts).
  { id: 'heritage-files', kind: 'report', domains: [], httpHosts: ['116.67.83.213'], pages: false },
];

/** 호스트가 도메인과 같거나 그 하위 도메인인가. */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase();
  return h === domain || h.endsWith(`.${domain}`);
}

/** 호스트에 해당하는 등록 사이트(HTTPS 기준). 없으면 undefined. */
export function siteForHost(host: string): SiteEntry | undefined {
  return SITES.find((site) => site.domains.some((domain) => hostMatchesDomain(host, domain)));
}

/** HTTP 주소로 받아 주는 등록 사이트(정확한 호스트). 없으면 undefined. */
export function siteForHttpHost(host: string): SiteEntry | undefined {
  const h = host.toLowerCase();
  return SITES.find((site) => site.httpHosts?.includes(h));
}

/**
 * 주소에 해당하는 등록 사이트. HTTPS는 도메인과 하위 도메인, HTTP는 `httpHosts`의 정확한 호스트만 본다.
 * 포트가 붙은 주소는 기본 포트가 아니면 해당하지 않는다.
 */
export function siteForUrl(url: URL): SiteEntry | undefined {
  if (url.port) return undefined;
  if (url.protocol === 'https:') return siteForHost(url.hostname);
  if (url.protocol === 'http:') return siteForHttpHost(url.hostname);
  return undefined;
}

/**
 * manifest의 콘텐츠 스크립트 `matches`와 `host_permissions`에 쓰는 매치 패턴(PLAN.md S8.1).
 * 도메인마다 `https://도메인/*`과 `https://*.도메인/*`을 만든다(크롬 문서가 `*.도메인`이 도메인 자신도 포함하는지
 * 밝히지 않아 둘 다 적는다). HTTP 예외 호스트는 `http://호스트/*`. 페이지가 없는 항목(`pages: false`)은 넣지 않는다.
 * wxt.config.ts와 콘텐츠 스크립트 엔트리포인트가 이 함수 하나를 쓴다.
 */
export function registeredMatchPatterns(): string[] {
  const patterns: string[] = [];
  for (const site of SITES) {
    if (site.pages === false) continue;
    for (const domain of site.domains) patterns.push(`https://${domain}/*`, `https://*.${domain}/*`);
    for (const host of site.httpHosts ?? []) patterns.push(`http://${host}/*`);
  }
  return [...new Set(patterns)];
}
