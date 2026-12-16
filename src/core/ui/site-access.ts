// 팝업의 "사이트" 탭이 보여 줄 현재 사이트의 상태와 허용할 출처를 정한다 (PLAN.md S8.3).
// 화면(DOM)은 popup/main.ts가 그린다. 여기는 순수 함수만 둔다.
import { hostMatchesDomain } from '../sites/registry';
import { isRegisteredSiteUrl, parseAllowedOrigin, type AllowedSite } from '../sites/site-policy';
import { proxyAllowHint, type ProxyAllowHint } from '../sites/proxy-hint';

export type SiteAccessState =
  /** http(s) 페이지가 아니다(새 탭, 크롬 설정 등) */
  | 'unsupported'
  /** 기본 등록 사이트: 허용할 필요가 없다 */
  | 'registered'
  /** 허용했고 이 기기에 권한도 있다 */
  | 'allowed'
  /** 허용 목록에는 있지만(다른 기기에서 동기화) 이 기기에 권한이 없다 */
  | 'needs-device-permission'
  /** 허용하지 않은 사이트 */
  | 'not-allowed';

export interface SiteAccess {
  state: SiteAccessState;
  /** 현재 호스트만 허용할 때의 출처(`https://lib.example.ac.kr`) */
  siteOrigin: string | null;
  /** 학교 프록시처럼 도메인 전체를 허용할 때의 출처(`https://*.example.ac.kr`). 너무 넓으면 null */
  proxyOrigin: string | null;
  /** 이 주소를 덮는 허용 항목 */
  entry: AllowedSite | null;
  /**
   * 4.13: 학교 프록시를 거친 등록 사이트 주소로 보이면 프록시로 허용할 출처. 사이트(kind 'site')로 허용하면 프록시 주소를 풀지 않아
   * 이름이 바뀌지 않는다. 허용한 항목이 이미 이 주소를 프록시로 덮으면 null.
   */
  proxyHint: ProxyAllowHint | null;
}

function parseHttpUrl(value: string | undefined): URL | null {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** 현재 호스트만 허용하는 출처 */
export function siteOriginFor(value: string | undefined): string | null {
  const url = parseHttpUrl(value);
  if (!url || url.port) return null;
  const origin = `${url.protocol}//${url.hostname.toLowerCase()}`;
  return parseAllowedOrigin(origin) ? origin : null;
}

/** 첫 이름표를 뗀 도메인 전체(`www-riss-kr.openlib.uos.ac.kr` → `https://*.openlib.uos.ac.kr`). 너무 넓으면 null */
export function proxyOriginFor(value: string | undefined): string | null {
  const url = parseHttpUrl(value);
  if (!url || url.port) return null;
  const labels = url.hostname.toLowerCase().split('.');
  if (labels.length < 3) return null;
  const origin = `${url.protocol}//*.${labels.slice(1).join('.')}`;
  return parseAllowedOrigin(origin) ? origin : null;
}

/** 주소를 덮는 허용 항목 */
export function allowedEntryForUrl(value: string | undefined, sites: readonly AllowedSite[]): AllowedSite | null {
  const url = parseHttpUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  for (const site of sites) {
    const parsed = parseAllowedOrigin(site.origin);
    if (!parsed || parsed.scheme !== url.protocol) continue;
    if (parsed.wildcard ? hostMatchesDomain(host, parsed.host) : host === parsed.host) return site;
  }
  return null;
}

/**
 * @param granted 허용 항목의 출처 → 이 기기에 권한이 있는가
 */
export function siteAccessFor(
  tabUrl: string | undefined,
  sites: readonly AllowedSite[],
  granted: (origin: string) => boolean,
): SiteAccess {
  const url = parseHttpUrl(tabUrl);
  if (!url) return { state: 'unsupported', siteOrigin: null, proxyOrigin: null, entry: null, proxyHint: null };
  const siteOrigin = siteOriginFor(tabUrl);
  const proxyOrigin = proxyOriginFor(tabUrl);
  if (isRegisteredSiteUrl(tabUrl))
    return { state: 'registered', siteOrigin, proxyOrigin, entry: null, proxyHint: null };
  const hint = proxyAllowHint(tabUrl);
  // 단일 사이트를 먼저 등록해도 이 기기에서 허용한 학교 프록시가 있으면 그 상태를 표시한다.
  const activeProxy =
    hint && sites.find((site) => site.kind === 'proxy' && site.origin === hint.origin && granted(site.origin));
  const entry = activeProxy ?? allowedEntryForUrl(tabUrl, sites);
  const proxyHint = hint && !(entry && entry.kind === 'proxy') ? hint : null;
  if (!entry) return { state: 'not-allowed', siteOrigin, proxyOrigin, entry: null, proxyHint };
  const state = granted(entry.origin) ? 'allowed' : 'needs-device-permission';
  return { state, siteOrigin, proxyOrigin, entry, proxyHint };
}
