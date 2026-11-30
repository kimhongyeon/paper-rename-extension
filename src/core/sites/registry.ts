// 확장이 기본으로 인식하는 사이트 목록. 호스트 판정은 이 목록과의 정확한 비교로만 한다(PLAN.md S1).
// 도메인 d는 호스트가 d와 같거나 `.d`로 끝날 때 해당한다(manifest 매치 패턴 `*://*.d/*`와 같은 범위).
// 1.0.0 기본 등록 범위는 PLAN.md 2.2절에 확정돼 있다. 목록에 없는 사이트는 사용자가 허용해야 한다.

export type SiteKind = 'paper' | 'report';

export interface SiteEntry {
  id: string;
  kind: SiteKind;
  domains: readonly string[];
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
  { id: 'riss', kind: 'paper', domains: ['riss.kr'] },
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
  // 국가유산 (원본 REPORT 정규식에서 옮김. nihc·gogung·nch는 콘텐츠 스크립트가 없었지만 논문 쪽이 손을 떼는 대상이다)
  { id: 'heritage', kind: 'report', domains: ['heritage.go.kr'] },
  { id: 'nrich', kind: 'report', domains: ['nrich.go.kr'] },
  { id: 'nihc', kind: 'report', domains: ['nihc.go.kr'] },
  { id: 'gogung', kind: 'report', domains: ['gogung.go.kr'] },
  { id: 'khs', kind: 'report', domains: ['khs.go.kr'] },
  { id: 'cha', kind: 'report', domains: ['cha.go.kr'] },
  { id: 'nch', kind: 'report', domains: ['nch.go.kr'] },
  { id: 'e-minwon', kind: 'report', domains: ['e-minwon.go.kr'] },
  { id: 'cihc', kind: 'report', domains: ['cihc.or.kr'] },
  { id: 'iha', kind: 'report', domains: ['iha.go.kr'] },
  // HTTP·IP 주소 처리는 2.7(S5)에서 정한다. 그때까지 원본과 같이 둔다.
  { id: 'heritage-ip', kind: 'report', domains: ['116.67.83.213'] },
];

/** 호스트가 도메인과 같거나 그 하위 도메인인가. */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase();
  return h === domain || h.endsWith(`.${domain}`);
}

/** 호스트에 해당하는 등록 사이트. 없으면 undefined. */
export function siteForHost(host: string): SiteEntry | undefined {
  return SITES.find((site) => site.domains.some((domain) => hostMatchesDomain(host, domain)));
}
