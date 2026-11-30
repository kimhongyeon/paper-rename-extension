// 이 프레임에서 보고서 쪽 콘텐츠 스크립트를 돌릴지 정한다.
// 도메인은 원본 archreport manifest의 content_scripts.matches와 같다.
// 2.7(PLAN.md S5): HTTPS 주소만 해당하고, HTTP는 등록 목록의 `httpHosts`(HTTPS로 넘겨 주지 않는 페이지 호스트)만 받는다.
// 파일 서버 116.67.83.213은 페이지가 없으므로 넣지 않는다.
import { siteForHttpHost } from './registry';

/** 도메인 자신과 그 하위 도메인(HTTPS). */
const REPORT_DOMAINS = [
  'heritage.go.kr',
  'cha.go.kr',
  'khs.go.kr',
  'e-minwon.go.kr',
  'nrich.go.kr',
  'cihc.or.kr',
  'iha.go.kr',
] as const;

export function isReportFrameUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const inDomains = REPORT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  if (!inDomains || url.port) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && siteForHttpHost(host)?.kind === 'report';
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
