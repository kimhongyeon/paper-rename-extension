// 팝업의 사이트 화면 (PLAN.md S8.3, 2.10 → 3.10에서 React로 옮김): 현재 탭의 지원 상태와 허용한 사이트 목록.
// 동작은 2.10과 같다. 허용 창은 클릭 핸들러 안에서 기다리지 않고 바로 연다(사용자 동작이어야 한다).
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { ALLOWED_SITES_KEY } from '../../core/sites/allowed-sites';
import { applyAllowGrant, recordAllowIntent, type RegistrationApi } from '../../core/sites/allowed-registration';
import {
  allowedSitePatterns,
  normalizeAllowedSites,
  type AllowedSite,
  type AllowedSiteKind,
} from '../../core/sites/site-policy';
import { siteAccessFor, type SiteAccess } from '../../core/ui/site-access';
import { Button } from '../components/Button';
import type { ActiveTab } from './api';

const KIND_LABEL: Record<AllowedSiteKind, string> = { site: '사이트', proxy: '학교 프록시' };

interface SiteState {
  sites: AllowedSite[];
  granted: Map<string, boolean>;
  access: SiteAccess;
}

export async function readSiteState(tab: ActiveTab): Promise<SiteState> {
  const items = await browser.storage.sync.get(ALLOWED_SITES_KEY).catch(() => ({}) as Record<string, unknown>);
  const sites = normalizeAllowedSites((items as Record<string, unknown>)[ALLOWED_SITES_KEY]);
  const entries = await Promise.all(
    sites.map(
      async (site) =>
        [
          site.origin,
          await browser.permissions.contains({ origins: allowedSitePatterns(site.origin) }).catch(() => false),
        ] as const,
    ),
  );
  const granted = new Map(entries);
  return { sites, granted, access: siteAccessFor(tab.url, sites, (origin) => granted.get(origin) === true) };
}

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : '';
  } catch {
    return '';
  }
}

/** 사용자가 정할 일이 있는가(탭 이름에 표시) */
export function siteNeedsAttention(access: SiteAccess | null): boolean {
  return access?.state === 'not-allowed' || access?.state === 'needs-device-permission';
}

export function SitePanel({ tab, onAccess }: { tab: ActiveTab; onAccess?: (access: SiteAccess) => void }) {
  const [state, setState] = useState<SiteState | null>(null);
  // 바뀐 뒤 다시 읽게 하는 표식
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((value) => value + 1);

  useEffect(() => {
    let active = true;
    void readSiteState(tab).then((next) => {
      if (!active) return;
      setState(next);
      onAccess?.(next.access);
    });
    return () => {
      active = false;
    };
  }, [tab, onAccess, version]);

  // 허용 창이 뜨면 팝업이 닫힐 수 있어, 목록·등록·주입은 백그라운드가 permissions.onAdded에서 의도를 보고 한다.
  const requestAllow = (origin: string, kind: AllowedSiteKind) => {
    const api = browser as unknown as RegistrationApi;
    const grant = { origin, kind, tabId: tab.id };
    void recordAllowIntent(api, grant);
    browser.permissions
      .request({ origins: allowedSitePatterns(origin) })
      // 이미 권한이 있었으면 허용 창도 onAdded도 없다. 팝업이 열려 있는 이 경우에는 여기서 마무리한다.
      .then((ok) => (ok ? applyAllowGrant(api, grant) : undefined))
      .then(() => refresh())
      .catch(() => undefined);
  };

  const removeSite = async (site: AllowedSite) => {
    const { sites } = await readSiteState(tab);
    await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: sites.filter((other) => other.origin !== site.origin) });
    await browser.permissions.remove({ origins: allowedSitePatterns(site.origin) }).catch(() => false);
    refresh();
  };

  if (!state) return <p className="text-sm text-text-muted">확인하는 중…</p>;
  const { access, sites, granted } = state;
  const host = hostOf(tab.url);

  return (
    <div className="flex flex-col gap-4 text-sm" aria-live="polite">
      <section className="flex flex-col gap-2">
        <h2 className="font-medium text-text">{access.state === 'unsupported' || !host ? '현재 탭' : host}</h2>
        {access.state === 'unsupported' ? (
          <p className="text-text-muted">웹 페이지가 아니라 이 탭에서는 쓸 수 없습니다.</p>
        ) : null}
        {access.state === 'registered' ? (
          <p className="text-text-muted">
            기본으로 지원하는 사이트입니다. 따로 허용하지 않아도 자동으로 이름을 바꿉니다.
          </p>
        ) : null}
        {access.state === 'allowed' && access.entry ? (
          <>
            <p className="text-text-muted">
              허용한 {KIND_LABEL[access.entry.kind]}입니다({access.entry.origin}). 자동으로 이름을 바꿉니다.
            </p>
            <div>
              <Button size="sm" onClick={() => void removeSite(access.entry as AllowedSite)}>
                허용 해제
              </Button>
            </div>
          </>
        ) : null}
        {access.state === 'needs-device-permission' && access.entry ? (
          <>
            <p className="text-text-muted">
              다른 기기에서 허용한 {KIND_LABEL[access.entry.kind]}입니다. 이 기기에서도 허용해야 동작합니다.
            </p>
            <div>
              <Button
                size="sm"
                variant="primary"
                onClick={() => requestAllow((access.entry as AllowedSite).origin, (access.entry as AllowedSite).kind)}
              >
                이 기기에서 허용
              </Button>
            </div>
          </>
        ) : null}
        {access.state === 'not-allowed' ? (
          <>
            <p className="text-text-muted">
              지원 목록에 없는 사이트입니다. 허용하면 이 사이트에서 받은 논문도 자동으로 이름을 바꿉니다. 허용하지
              않아도 논문 탭에서 서지 확인·복사는 됩니다.
            </p>
            <div className="flex flex-col items-start gap-1.5">
              {access.siteOrigin ? (
                <Button size="sm" variant="primary" onClick={() => requestAllow(access.siteOrigin as string, 'site')}>
                  이 사이트에서 자동으로 이름 바꾸기
                </Button>
              ) : null}
              {access.proxyOrigin ? (
                <Button size="sm" onClick={() => requestAllow(access.proxyOrigin as string, 'proxy')}>
                  학교 프록시로 허용 ({access.proxyOrigin.replace(/^https?:\/\//, '')} 전체)
                </Button>
              ) : null}
            </div>
          </>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium text-text">허용한 사이트</h3>
        {sites.length ? (
          <ul className="flex flex-col gap-1.5">
            {sites.map((site) => {
              const ok = granted.get(site.origin) === true;
              return (
                <li key={site.origin} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-text">{site.origin.replace(/^https:\/\//, '')}</span>
                  <span className={`text-xs ${ok ? 'text-text-muted' : 'text-danger'}`}>
                    {KIND_LABEL[site.kind]}
                    {ok ? '' : ' · 이 기기에서 허용 필요'}
                  </span>
                  {ok ? null : (
                    <Button size="sm" onClick={() => requestAllow(site.origin, site.kind)}>
                      허용
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => void removeSite(site)}>
                    해제
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-text-muted">아직 없습니다.</p>
        )}
      </section>
    </div>
  );
}
