// 이 프레임에서 보고서 쪽 콘텐츠 스크립트를 돌릴지 정한다.
// 원본 archreport manifest의 content_scripts.matches와 같은 범위다(1단계 동작 보존).
// 범위를 정확한 도메인으로 좁히고 HTTP·IP를 정리하는 것은 2단계(S1, S5)에서 한다.

/** `*://*.도메인/*`과 같은 범위: 도메인 자신과 그 하위 도메인, http·https. */
const REPORT_DOMAINS = [
  'heritage.go.kr',
  'cha.go.kr',
  'khs.go.kr',
  'e-minwon.go.kr',
  'nrich.go.kr',
  'cihc.or.kr',
  'iha.go.kr',
] as const;

/** `http://116.67.83.213/*`: 이 주소는 HTTP일 때만 해당한다. */
const REPORT_HTTP_HOSTS = ['116.67.83.213'] as const;

export function isReportFrameUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'http:' && (REPORT_HTTP_HOSTS as readonly string[]).includes(host)) return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return REPORT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * 현재 프레임의 판정용 주소. about:blank·blob 프레임은 원본 manifest의 match_origin_as_fallback처럼
 * 부모(만든 쪽)의 출처로 판단한다.
 */
export function frameUrlForMatching(location: Pick<Location, 'href' | 'protocol' | 'origin'>): string {
  if (location.protocol === 'http:' || location.protocol === 'https:') return location.href;
  if (location.origin && location.origin !== 'null') return `${location.origin}/`;
  return '';
}
