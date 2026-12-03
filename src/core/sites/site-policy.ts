// 사이트 판정. 두 종류가 있다(PLAN.md S1).
//
// 1) 엄격한 판정 — isAcademicSite, isReportSite
//    등록 사이트(registry.ts)와의 정확한 호스트 비교, 그리고 사용자가 허용한 프록시에서만 프록시 주소를 풀어 본다.
//    다운로드·컨텍스트를 "가져가는" 판단에 쓴다.
// 2) 느슨한 판정 — looksLikeAcademicSite, looksLikeReportSite, academicSourceUrl, urlCandidates
//    원본(legacy-paper/src/site-policy.js) 그대로. 어느 호스트에서든 하이픈 호스트·URL 파라미터·경로에 박힌 주소를 풀어 본다.
//    유사 호스트에 속을 수 있으므로 "손을 떼는" 판단(상대 쪽에 양보, 순서 정하기)과 파서 힌트에만 쓴다.
//    손을 떼는 판단은 속아도 결과가 "이름을 안 바꿈"이라 안전하다.
import { hostMatchesDomain, siteForUrl, SITES, type SiteKind } from './registry';

const ACADEMIC =
  /(?:^|\.)(?:riss\.kr|dbpia\.(?:co\.kr|com)|kiss\.kstudy\.com|kci\.go\.kr|earticle\.net|scholar\.kyobobook\.co\.kr|koreascience\.(?:or\.kr|kr)|scienceon\.kisti\.re\.kr|krm\.or\.kr|nanet\.go\.kr|nl\.go\.kr|scholar\.google\.[a-z.]+|dcollection(?:\.net|\.[a-z0-9.-]+)|history\.seoul\.go\.kr)(?:\.|$)/i;
const REPORT =
  /(?:^|\.)(?:heritage\.go\.kr|nrich\.go\.kr|nihc\.go\.kr|gogung\.go\.kr|khs\.go\.kr|e[.-]minwon\.go\.kr|cihc\.or\.kr|iha\.go\.kr|116\.67\.83\.213)(?:\.|$)/i;

const URL_PARAM_KEYS = ['url', 'target', 'dest', 'destination', 'redirect', 'redirectUrl', 'redirect_uri', 'qurl'];

export function urlCandidates(value: unknown): URL[] {
  const result: URL[] = [];
  const seen = new Set<string>();
  const queue: { value: string; depth: number }[] = [{ value: String(value || ''), depth: 0 }];
  while (queue.length && result.length < 12) {
    const next = queue.shift()!;
    if (next.depth > 3 || seen.has(next.value)) continue;
    seen.add(next.value);
    let url: URL;
    try {
      url = new URL(next.value);
    } catch {
      continue;
    }
    if (url.protocol === 'blob:') {
      queue.push({ value: url.pathname, depth: next.depth + 1 });
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    result.push(url);
    // Only unwrap URL-valued parameters, never a free-text search query.
    for (const key of URL_PARAM_KEYS) {
      let embedded = url.searchParams.get(key) || '';
      for (let i = 0; i < 2 && !/^https?:\/\//i.test(embedded); i++) {
        try {
          embedded = decodeURIComponent(embedded);
        } catch {
          break;
        }
      }
      if (/^https?:\/\//i.test(embedded)) queue.push({ value: embedded, depth: next.depth + 1 });
    }
    let pathname = url.pathname;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // 잘못된 퍼센트 인코딩이면 원래 경로를 그대로 쓴다.
    }
    const embeddedPath = pathname.match(/https?:\/\/[^\s]+/i);
    if (embeddedPath) queue.push({ value: embeddedPath[0], depth: next.depth + 1 });
  }
  return result;
}

function normalizedHost(url: URL): string {
  return url.hostname
    .toLowerCase()
    .replace(/-ssl(?=\.|$)/g, '')
    .replace(/-/g, '.');
}

function matches(url: URL, pattern: RegExp): boolean {
  // Check the real hostname first: e-minwon is a legitimate hyphenated name.
  return pattern.test(url.hostname) || pattern.test(normalizedHost(url));
}

/** 느슨한 판정(원본 isReportSite). 손을 떼는 판단에만 쓴다. */
export function looksLikeReportSite(value: unknown): boolean {
  return urlCandidates(value).some((url) => matches(url, REPORT));
}

/** 느슨한 판정(원본 isAcademicSite). 손을 떼는 판단과 화면 표시에만 쓴다. */
export function looksLikeAcademicSite(value: unknown): boolean {
  return !looksLikeReportSite(value) && urlCandidates(value).some((url) => matches(url, ACADEMIC));
}

/** 프록시 주소에서 원래 학술 사이트 주소를 짐작한다(느슨함). 사이트별 파서를 고르는 힌트로만 쓴다. */
export function academicSourceUrl(value: unknown): string {
  const candidates = urlCandidates(value);
  const url = candidates
    .slice()
    .reverse()
    .find((candidate) => matches(candidate, ACADEMIC));
  if (!url) return (value as string) || '';
  const normalized = new URL(url.href);
  normalized.hostname = normalizedHost(url);
  return normalized.href;
}

export function sameUrl(left: unknown, right: unknown): boolean {
  if (!left || !right) return false;
  try {
    const a = new URL(String(left));
    const b = new URL(String(right));
    a.hash = '';
    b.hash = '';
    return a.href === b.href;
  } catch {
    return false;
  }
}

// ── 사용자가 허용한 사이트·프록시 ──

export type AllowedSiteKind = 'site' | 'proxy';

/**
 * 사용자가 허용한 사이트. origin은 `https://lib.example.ac.kr`(그 호스트만) 또는
 * `https://*.openlib.uos.ac.kr`(그 도메인과 하위 도메인) 형식이다. 권한 요청 흐름은 2.10(S8.3)에서 만든다.
 */
export interface AllowedSite {
  origin: string;
  kind: AllowedSiteKind;
}

interface ParsedOrigin {
  scheme: 'http:' | 'https:';
  host: string;
  wildcard: boolean;
}

const ORIGIN_PATTERN = /^(https?):\/\/(\*\.)?([a-z0-9.-]+)\/?$/i;

/** 국가 코드 아래의 일반 2단계 이름(ac.kr, co.uk, com.au …). 이 아래 전체를 와일드카드로 허용하지 않는다. */
const GENERIC_SECOND_LEVEL = /^(?:ac|co|go|or|re|ne|pe|ed|es|hs|ms|kg|mil|com|net|org|edu|gov)$/;

/** `*.호스트`가 너무 넓은가: 최상위 도메인 하나(`*.com`)나 국가 코드 아래 일반 이름(`*.ac.kr`) 전체. */
function isTooBroadWildcard(host: string): boolean {
  const labels = host.split('.');
  return labels.length < 2 || (labels.length === 2 && GENERIC_SECOND_LEVEL.test(labels[0]!));
}

export function parseAllowedOrigin(origin: string): ParsedOrigin | null {
  const m = ORIGIN_PATTERN.exec(String(origin || '').trim());
  if (!m) return null;
  const host = m[3]!.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') || host.startsWith('.') || host.includes('..')) return null;
  const wildcard = Boolean(m[2]);
  // 2.10(PLAN.md S8.3): 권한 요청과 콘텐츠 스크립트 등록의 단위가 되므로 너무 넓은 와일드카드는 받지 않는다.
  if (wildcard && isTooBroadWildcard(host)) return null;
  return { scheme: `${m[1]!.toLowerCase()}:` as ParsedOrigin['scheme'], host, wildcard };
}

/** 허용 항목이 덮는 매치 패턴. 와일드카드는 도메인 자신과 하위 도메인을 모두 넣는다. */
export function allowedSitePatterns(origin: string): string[] {
  const parsed = parseAllowedOrigin(origin);
  if (!parsed) return [];
  const base = `${parsed.scheme}//${parsed.host}/*`;
  return parsed.wildcard ? [base, `${parsed.scheme}//*.${parsed.host}/*`] : [base];
}

/** 저장소에서 읽은 값을 검사해 올바른 항목만 남긴다. */
export function normalizeAllowedSites(value: unknown): AllowedSite[] {
  if (!Array.isArray(value)) return [];
  const result: AllowedSite[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { origin, kind } = item as { origin?: unknown; kind?: unknown };
    if (typeof origin !== 'string' || (kind !== 'site' && kind !== 'proxy')) continue;
    if (!parseAllowedOrigin(origin)) continue;
    result.push({ origin, kind });
  }
  return result;
}

let allowedSites: AllowedSite[] = [];

/** 허용 목록을 바꾼다. 저장소에서 읽는 일은 allowed-sites.ts가 한다. */
export function setAllowedSites(value: unknown): void {
  allowedSites = normalizeAllowedSites(value);
}

export function getAllowedSites(): readonly AllowedSite[] {
  return allowedSites;
}

function originMatches(url: URL, parsed: ParsedOrigin): boolean {
  if (url.protocol !== parsed.scheme) return false;
  const host = url.hostname.toLowerCase();
  return parsed.wildcard ? hostMatchesDomain(host, parsed.host) : host === parsed.host;
}

function allowedEntryFor(
  url: URL,
  kind?: AllowedSiteKind,
  sites: readonly AllowedSite[] = allowedSites,
): (AllowedSite & { parsed: ParsedOrigin }) | undefined {
  for (const entry of sites) {
    if (kind && entry.kind !== kind) continue;
    const parsed = parseAllowedOrigin(entry.origin);
    if (parsed && originMatches(url, parsed)) return { ...entry, parsed };
  }
  return undefined;
}

/** 사용자가 허용한 프록시의 주소인가. */
export function isAllowedProxyUrl(value: unknown): boolean {
  return trustedCandidates(value).some((url) => Boolean(allowedEntryFor(url, 'proxy')));
}

function toUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * 허용한 프록시 호스트 이름에 담긴 원래 호스트를 찾는다.
 * 예: 프록시 `*.openlib.uos.ac.kr`에서 `www-riss-kr-ssl.openlib.uos.ac.kr` → 등록 사이트 `riss.kr`.
 * 등록 도메인을 하이픈 형식으로 바꿔 정확히 비교하므로 `e-minwon` 같은 하이픈 도메인도 맞는다.
 */
function decodeProxyHost(host: string, proxyDomain: string): string | null {
  if (!host.endsWith(`.${proxyDomain}`)) return null;
  const label = host.slice(0, -(proxyDomain.length + 1)).replace(/-ssl$/, '');
  if (!label || label.includes('.')) return null;
  for (const site of SITES) {
    for (const domain of site.domains) {
      const hyphenated = domain.replace(/\./g, '-');
      if (label === hyphenated) return domain;
      if (label.endsWith(`-${hyphenated}`))
        return `${label.slice(0, -(hyphenated.length + 1)).replace(/-/g, '.')}.${domain}`;
    }
  }
  return null;
}

const MAX_TRUSTED_CANDIDATES = 12;

/**
 * 엄격한 판정에 쓰는 주소 후보. blob 주소는 만든 쪽 출처로 풀고(다른 사이트가 위조할 수 없다),
 * 사용자가 허용한 프록시에서만 하이픈 호스트·URL 파라미터·경로에 박힌 주소를 푼다.
 */
function trustedCandidates(value: unknown, sites: readonly AllowedSite[] = allowedSites): URL[] {
  const result: URL[] = [];
  const seen = new Set<string>();
  const queue: { value: string; depth: number }[] = [{ value: String(value || ''), depth: 0 }];
  while (queue.length && result.length < MAX_TRUSTED_CANDIDATES) {
    const next = queue.shift()!;
    if (next.depth > 3 || seen.has(next.value)) continue;
    seen.add(next.value);
    const url = toUrl(next.value);
    if (!url) continue;
    if (url.protocol === 'blob:') {
      queue.push({ value: url.pathname, depth: next.depth + 1 });
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    result.push(url);
    const proxy = allowedEntryFor(url, 'proxy', sites);
    if (!proxy) continue;
    // 허용한 프록시: 원래 주소를 풀어 본다.
    if (proxy.parsed.wildcard) {
      const decodedHost = decodeProxyHost(url.hostname.toLowerCase(), proxy.parsed.host);
      if (decodedHost) {
        const decoded = new URL(url.href);
        decoded.protocol = 'https:';
        decoded.hostname = decodedHost;
        decoded.port = '';
        queue.push({ value: decoded.href, depth: next.depth + 1 });
      }
    }
    for (const key of URL_PARAM_KEYS) {
      let embedded = url.searchParams.get(key) || '';
      for (let i = 0; i < 2 && !/^https?:\/\//i.test(embedded); i++) {
        try {
          embedded = decodeURIComponent(embedded);
        } catch {
          break;
        }
      }
      if (/^https?:\/\//i.test(embedded)) queue.push({ value: embedded, depth: next.depth + 1 });
    }
    let pathname = url.pathname;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // 잘못된 퍼센트 인코딩이면 원래 경로를 그대로 쓴다.
    }
    const embeddedPath = pathname.match(/https?:\/\/[^\s]+/i);
    if (embeddedPath) queue.push({ value: embeddedPath[0], depth: next.depth + 1 });
  }
  return result;
}

function registeredKind(url: URL): SiteKind | undefined {
  return siteForUrl(url)?.kind;
}

/**
 * 엄격한 판정: 등록된 국가유산 사이트(또는 허용한 프록시를 거친 주소)인가.
 * 다운로드·컨텍스트를 가져가는 판단에 쓴다.
 */
export function isReportSite(value: unknown): boolean {
  return trustedCandidates(value).some((url) => registeredKind(url) === 'report');
}

/**
 * 엄격한 판정: 등록된 학술 사이트, 허용한 프록시를 거친 학술 사이트 주소, 또는 사용자가 허용한 사이트인가.
 * 보고서 사이트는 모두 등록돼 있으므로 사용자가 허용한 사이트(kind 'site')는 논문 쪽으로 본다.
 * 보고서 사이트처럼 보이는 주소는 제외한다(원본과 같이 보고서 쪽에 양보).
 */
export function isAcademicSite(value: unknown): boolean {
  if (looksLikeReportSite(value)) return false;
  return trustedCandidates(value).some(
    (url) => registeredKind(url) === 'paper' || Boolean(allowedEntryFor(url, 'site')),
  );
}

/**
 * 서지 근거 없이도 논문 페이지로 볼 수 있는 주소인가: 등록된 학술 사이트, 또는 허용한 프록시를 풀어 나온 등록 학술 사이트.
 * 사용자가 허용한 일반 사이트(kind 'site')는 넣지 않는다. 허용은 콘텐츠 스크립트를 돌리게 할 뿐, 그 사이트의
 * 아무 페이지나 논문으로 보게 하지 않는다(서지 메타 태그나 ScholarlyArticle JSON-LD가 있어야 한다, 2.10 리뷰).
 */
export function isKnownAcademicSite(value: unknown): boolean {
  if (looksLikeReportSite(value)) return false;
  return trustedCandidates(value).some((url) => registeredKind(url) === 'paper');
}

/** 등록 사이트(논문·보고서)의 주소인가. 프록시는 풀지 않는다. 허용 목록을 기다릴 필요가 있는지 고를 때 쓴다. */
export function isRegisteredSiteUrl(value: unknown): boolean {
  const url = toUrl(String(value || ''));
  if (!url) return false;
  const target = url.protocol === 'blob:' ? toUrl(url.pathname) : url;
  return Boolean(target && registeredKind(target));
}

/** 사용자가 허용한 일반 사이트(kind 'site')의 주소인가. */
export function isAllowedSiteUrl(value: unknown): boolean {
  return trustedCandidates(value).some((url) => Boolean(allowedEntryFor(url, 'site')));
}

/**
 * 4.13: 이 주소를 학교 프록시로 허용하면(kind 'proxy') 등록 사이트의 주소로 풀리는가. 풀리면 허용할 출처와 풀린 등록 사이트.
 * 런타임과 같은 풀이(trustedCandidates)에 가상의 허용 목록을 넘겨 본다(모듈의 허용 목록은 건드리지 않는다).
 * - 하이픈 호스트(`www-riss-kr.openlib.uos.ac.kr`): 첫 이름표를 뗀 도메인 전체(`https://*.openlib.uos.ac.kr`). 같은 학교의 다른 DB도 덮는다.
 * - 경로·주소 파라미터에 원래 주소를 담는 프록시(`libproxy.univ.ac.kr/_Lib_Proxy_Url/https://…`, `?url=`): 그 호스트만.
 * 도메인 전체보다 호스트 하나를 먼저 본다(더 좁은 권한). 포트가 붙은 주소는 허용할 수 없어 null.
 */
export interface ProxyAllowHint {
  /** 허용할 출처(호스트 하나 또는 `*.도메인`) */
  origin: string;
  /** 풀린 등록 사이트의 id */
  target: string;
  /** 풀린 등록 사이트의 대표 도메인(화면 표시용) */
  targetDomain: string;
}

export function proxyAllowHint(value: unknown): ProxyAllowHint | null {
  const url = toUrl(String(value || ''));
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.port) return null;
  if (siteForUrl(url)) return null;
  const host = url.hostname.toLowerCase();
  const labels = host.split('.');
  const origins = [`${url.protocol}//${host}`];
  if (labels.length >= 3) origins.push(`${url.protocol}//*.${labels.slice(1).join('.')}`);
  for (const origin of origins) {
    if (!parseAllowedOrigin(origin)) continue;
    const target = trustedCandidates(url.href, [{ origin, kind: 'proxy' }])
      .slice(1)
      .map((candidate) => siteForUrl(candidate))
      .find((site) => site !== undefined);
    if (target) return { origin, target: target.id, targetDomain: target.domains[0] ?? target.id };
  }
  return null;
}
