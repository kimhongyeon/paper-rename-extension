// 4.13(PLAN.md 10.6): 학교 프록시 알아보기. 팝업·옵션 화면만 쓴다(콘텐츠 스크립트에 넣지 않으려고 site-policy와 나눴다:
// legacy 모듈이 site-policy를 이름공간째로 가져와 그 모듈의 내보내기가 모두 콘텐츠 스크립트에 들어간다).
import { siteForUrl } from './registry';
import { parseAllowedOrigin, trustedCandidates } from './site-policy';

function toUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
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
