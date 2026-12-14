import { SITES, siteForUrl } from './registry';
import { trustedCandidates, type AllowedSite } from './site-policy';

export const DISABLED_SITES_KEY = 'disabledBuiltinSites';

export function disabledIds(items: Record<string, unknown> | undefined) {
  const raw = items?.[DISABLED_SITES_KEY];
  return Array.isArray(raw)
    ? SITES.filter((site) => site.pages !== false && raw.includes(site.id)).map((site) => site.id)
    : [];
}

export function builtinSite(url: unknown, sites?: readonly AllowedSite[]) {
  return trustedCandidates(url, sites)
    .map(siteForUrl)
    .find((site) => site && site.pages !== false);
}

export function siteDisabled(url: unknown, items: Record<string, unknown> | undefined, sites?: readonly AllowedSite[]) {
  const disabled = disabledIds(items);
  if (!disabled.length) return false;
  return trustedCandidates(url, sites).some((candidate) => {
    const id = siteForUrl(candidate)?.id;
    return id && disabled.includes(id === 'heritage-files' ? 'heritage' : id);
  });
}

// 바깥 페이지에서 끈 기능이 다른 등록 사이트의 iframe에서 실행되지 않게 한다.
export function frameDisabled(items: Record<string, unknown> | undefined) {
  return (
    siteDisabled(location.href, items) ||
    Array.from(location.ancestorOrigins ?? []).some((origin) => siteDisabled(origin, items))
  );
}
