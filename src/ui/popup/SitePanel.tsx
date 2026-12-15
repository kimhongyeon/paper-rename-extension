// 팝업의 사이트 화면 (PLAN.md S8.3, 2.10 → 3.10에서 React로 옮김): 현재 탭의 지원 상태와 허용한 사이트 목록.
// 동작은 2.10과 같다. 허용 창은 클릭 핸들러 안에서 기다리지 않고 바로 연다(사용자 동작이어야 한다).
import { useEffect, useId, useState } from 'react';
import { browser } from 'wxt/browser';
import { ALLOWED_SITES_KEY } from '../../core/sites/allowed-sites';
import { applyAllowGrant, recordAllowIntent, type RegistrationApi } from '../../core/sites/allowed-registration';
import {
  allowedSitePatterns,
  normalizeAllowedSites,
  type AllowedSite,
  type AllowedSiteKind,
} from '../../core/sites/site-policy';
import { proxyAllowHint, type ProxyAllowHint } from '../../core/sites/proxy-hint';
import { builtinSite, disabledIds, DISABLED_SITES_KEY } from '../../core/sites/site-preferences';
import { SiteList } from '../options/LearnedSites';
import { type SiteEntry } from '../../core/sites/registry';
import { Switch } from './parts';
import { Button } from '../components/Button';
import { t } from '../i18n';
import type { ActiveTab } from './api';
import { proxyOriginFor, siteAccessFor, siteOriginFor, type SiteAccess } from '../../core/ui/site-access';

const kindLabel = (kind: AllowedSiteKind): string =>
  t(kind === 'proxy' ? 'popup.site.kindProxy' : 'popup.site.kindSite');

interface SiteState {
  disabled: string[];
  sites: AllowedSite[];
  granted: Map<string, boolean>;
  access: SiteAccess;
}

export async function readSiteState(tab: ActiveTab): Promise<SiteState> {
  const items = await browser.storage.sync.get([ALLOWED_SITES_KEY, DISABLED_SITES_KEY]);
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
  return {
    disabled: disabledIds(items),
    sites,
    granted,
    access: siteAccessFor(tab.url, sites, (origin) => granted.get(origin) === true),
  };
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

/**
 * @param mode popup: 현재 탭의 상태와 허용 단추. options(3.11): 현재 탭 대신 주소를 적어 허용하는 칸.
 */
export function SitePanel({
  tab,
  onAccess,
  mode = 'popup',
}: {
  tab: ActiveTab;
  onAccess?: (access: SiteAccess) => void;
  mode?: 'popup' | 'options';
}) {
  const [version, setVersion] = useState(0);
  const [siteError, setSiteError] = useState(false);
  useEffect(() => {
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === 'sync' && DISABLED_SITES_KEY in changes) setVersion((v) => v + 1);
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, []);
  const pageKey = `${tab.id ?? ''}:${tab.url ?? ''}`;
  const [loaded, setLoaded] = useState<{ pageKey: string; state: SiteState } | null>(null);
  const [errorPage, setErrorPage] = useState<string | null>(null);
  const state = loaded?.pageKey === pageKey ? loaded.state : null;
  const refresh = () => setVersion((value) => value + 1);

  useEffect(() => {
    let active = true;
    void readSiteState(tab).then(
      (next) => {
        if (!active) return;
        setErrorPage(null);
        setLoaded({ pageKey, state: next });
        onAccess?.(next.access);
      },
      () => {
        if (!active) return;
        setLoaded(null);
        setErrorPage(pageKey);
      },
    );
    return () => {
      active = false;
    };
  }, [tab, onAccess, version, pageKey]);

  // 허용 창이 뜨면 팝업이 닫힐 수 있어, 목록·등록·주입은 백그라운드가 permissions.onAdded에서 의도를 보고 한다.
  const requestAllow = (origin: string, kind: AllowedSiteKind) => {
    const api = browser as unknown as RegistrationApi;
    const grant = { origin, kind, tabId: tab.id };
    void recordAllowIntent(api, grant);
    browser.permissions
      .request({ origins: allowedSitePatterns(origin) })
      // 이미 권한이 있었으면 허용 창도 onAdded도 없다. 팝업이 열려 있는 이 경우에는 여기서 마무리한다.
      .then((ok) => (ok ? applyAllowGrant(api, grant) : undefined))
      .catch(() => undefined)
      .finally(refresh);
  };

  const removeSite = async (site: AllowedSite) => {
    setSiteError(false);
    try {
      const items = await browser.storage.sync.get(ALLOWED_SITES_KEY);
      const sites = normalizeAllowedSites((items as Record<string, unknown>)[ALLOWED_SITES_KEY]);
      await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: sites.filter((other) => other.origin !== site.origin) });
      await browser.permissions.remove({ origins: allowedSitePatterns(site.origin) }).catch(() => false);
      refresh();
    } catch {
      setSiteError(true);
    }
  };

  if (!state && errorPage === pageKey)
    return (
      <div role="alert" className="flex items-center gap-2 text-sm text-danger">
        {t('popup.site.readFailed')}
        <Button size="sm" onClick={refresh}>
          {t('popup.paper.retryRead')}
        </Button>
      </div>
    );
  if (!state) return <p className="text-sm text-text-muted">{t('popup.site.checking')}</p>;
  const { access, sites, granted } = state;
  const host = hostOf(tab.url);
  const current = builtinSite(
    tab.url,
    sites.filter((site) => granted.get(site.origin)),
  );
  const setEnabled = async (id: string, enabled: boolean) => {
    setSiteError(false);
    try {
      const disabled = new Set(disabledIds(await browser.storage.sync.get(DISABLED_SITES_KEY)));
      if (enabled) disabled.delete(id);
      else disabled.add(id);
      await browser.storage.sync.set({ [DISABLED_SITES_KEY]: [...disabled] });
    } catch {
      setSiteError(true);
    }
  };
  const siteSwitch = (site: SiteEntry) => (
    <Switch
      key={site.id}
      checked={!state.disabled.includes(site.id)}
      label={t('popup.site.autoSite', { domain: site.domains[0] ?? site.id })}
      onChange={(value) => void setEnabled(site.id, value)}
    />
  );

  const allowedRow = (site: AllowedSite) => {
    const ok = granted.get(site.origin) === true;
    return (
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-text">{site.origin.replace(/^https:\/\//, '')}</span>
        <span className={`text-xs ${ok ? 'text-text-muted' : 'text-danger'}`}>
          {kindLabel(site.kind)}
          {ok ? '' : t('popup.site.needsDevice')}
        </span>
        {ok ? null : (
          <Button size="sm" onClick={() => requestAllow(site.origin, site.kind)}>
            {t('popup.site.allow')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => void removeSite(site)}>
          {t('popup.site.remove')}
        </Button>
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-4 text-sm" aria-live="polite">
      {siteError && (
        <p role="alert" className="text-danger">
          {t('common.saveFailed')}
        </p>
      )}
      {mode === 'options' ? (
        <>
          <AddSiteForm onAllow={requestAllow} />
          <SiteList sites={sites} renderAllowed={allowedRow} renderBuiltin={siteSwitch} />
        </>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="font-medium text-text">
            {access.state === 'unsupported' || !host ? t('popup.site.currentTab') : host}
          </h2>
          {access.state === 'unsupported' ? <p className="text-text-muted">{t('popup.site.unsupported')}</p> : null}
          {current ? (
            <>
              {siteSwitch(current)}
              <p className="text-text-muted">{t('popup.site.registered')}</p>
            </>
          ) : null}
          {access.state === 'allowed' && access.entry ? (
            <>
              {access.proxyHint ? (
                <KindMismatch access={access} onAllow={requestAllow} />
              ) : (
                <p className="text-text-muted">
                  {t('popup.site.allowedHere', { kind: kindLabel(access.entry.kind), origin: access.entry.origin })}
                </p>
              )}
              <div>
                <Button size="sm" onClick={() => void removeSite(access.entry as AllowedSite)}>
                  {t('popup.site.removeAllow')}
                </Button>
              </div>
            </>
          ) : null}
          {access.state === 'needs-device-permission' && access.entry ? (
            <>
              <p className="text-text-muted">{t('popup.site.otherDevice', { kind: kindLabel(access.entry.kind) })}</p>
              <div>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => requestAllow((access.entry as AllowedSite).origin, (access.entry as AllowedSite).kind)}
                >
                  {t('popup.site.allowOnDevice')}
                </Button>
              </div>
            </>
          ) : null}
          {access.state === 'not-allowed' && access.proxyHint ? (
            <>
              <p className="text-text-muted">{t('popup.site.proxyHint', { site: access.proxyHint.targetDomain })}</p>
              <div className="flex flex-col items-start gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => requestAllow((access.proxyHint as ProxyAllowHint).origin, 'proxy')}
                >
                  {proxyLabel(access.proxyHint.origin)}
                </Button>
                {access.siteOrigin && access.siteOrigin !== access.proxyHint.origin ? (
                  <Button size="sm" variant="ghost" onClick={() => requestAllow(access.siteOrigin as string, 'site')}>
                    {t('popup.site.allowSite')}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
          {access.state === 'not-allowed' && !access.proxyHint ? (
            <>
              <p className="text-text-muted">
                {t(access.siteOrigin || access.proxyOrigin ? 'popup.site.notAllowed' : 'popup.site.cannotAllow')}
              </p>
              <div className="flex flex-col items-start gap-1.5">
                {access.siteOrigin ? (
                  <Button size="sm" variant="primary" onClick={() => requestAllow(access.siteOrigin as string, 'site')}>
                    {t('popup.site.allowSite')}
                  </Button>
                ) : null}
                {access.proxyOrigin ? (
                  <Button size="sm" onClick={() => requestAllow(access.proxyOrigin as string, 'proxy')}>
                    {t('popup.site.allowProxy', { domain: access.proxyOrigin.replace(/^https?:\/\//, '') })}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      )}

      {mode === 'popup' && (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-text">{t('popup.site.allowedList')}</h3>
          {sites.length ? (
            <ul className="flex flex-col gap-1.5">
              {sites.map((site) => {
                return <li key={site.origin}>{allowedRow(site)}</li>;
              })}
            </ul>
          ) : (
            <p className="text-text-muted">{t('popup.site.none')}</p>
          )}
        </section>
      )}
    </div>
  );
}

function proxyLabel(origin: string) {
  const domain = displayOrigin(origin);
  return domain.startsWith('*.') ? t('popup.site.allowProxy', { domain }) : t('popup.site.allowProxyHost', { domain });
}

const displayOrigin = (origin: string) => origin.replace(/^https?:\/\//, '');

/**
 * 4.13: 사이트(kind 'site')로 허용했지만 학교 프록시를 거친 주소로 보인다. 같은 출처면 종류만 바꾸고(권한은 이미 있다),
 * 다른 출처(하이픈 호스트 → 도메인 전체)면 프록시 출처를 새로 허용한다. 앞의 항목은 지우지 않는다.
 */
function KindMismatch({
  access,
  onAllow,
}: {
  access: SiteAccess;
  onAllow: (origin: string, kind: AllowedSiteKind) => void;
}) {
  const hint = access.proxyHint as ProxyAllowHint;
  const sameOrigin = access.entry?.origin === hint.origin;
  return (
    <div className="flex flex-col items-start gap-1.5 rounded-md border border-accent bg-accent-soft px-3 py-2">
      <p className="text-text">{t('popup.site.kindMismatch', { site: hint.targetDomain })}</p>
      <Button size="sm" variant="primary" onClick={() => onAllow(hint.origin, 'proxy')}>
        {sameOrigin
          ? t('popup.site.switchToProxy')
          : t('popup.site.allowProxy', { domain: displayOrigin(hint.origin) })}
      </Button>
    </div>
  );
}

/** 옵션 페이지: 주소를 적어 허용한다(허용 창은 단추를 누른 그 자리에서 연다). */
function AddSiteForm({ onAllow }: { onAllow: (origin: string, kind: AllowedSiteKind) => void }) {
  const id = useId();
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
  // 4.13: 학교 프록시를 거친 등록 사이트 주소면 그 모양에 맞는 출처(호스트 하나 또는 도메인 전체)로 프록시 허용을 한다.
  const hint = address.trim() ? proxyAllowHint(normalized) : null;
  const allow = (kind: AllowedSiteKind) => {
    const origin = kind === 'site' ? siteOriginFor(normalized) : hint ? hint.origin : proxyOriginFor(normalized);
    if (!address.trim() || !origin) {
      setError(kind === 'site' ? t('popup.site.badSiteAddress') : t('popup.site.badProxyAddress'));
      return;
    }
    setError('');
    onAllow(origin, kind);
  };
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium text-text">{t('popup.site.addTitle')}</h2>
      <p className="text-text-muted">{t('popup.site.addHelp')}</p>
      <label htmlFor={id} className="text-xs font-medium text-text">
        {t('popup.site.address')}
      </label>
      <input
        id={id}
        value={address}
        onChange={(event) => setAddress(event.target.value)}
        placeholder="https://journal.example.org"
        aria-invalid={error ? true : undefined}
        className="rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text aria-invalid:border-danger"
      />
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p className="text-xs text-text-muted">
          {t('popup.site.addressProxyHint', { site: hint.targetDomain, domain: displayOrigin(hint.origin) })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant={hint ? undefined : 'primary'} onClick={() => allow('site')}>
          {t('popup.site.allowOnlySite')}
        </Button>
        <Button size="sm" variant={hint ? 'primary' : undefined} onClick={() => allow('proxy')}>
          {hint ? proxyLabel(hint.origin) : t('popup.site.allowAsProxy')}
        </Button>
      </div>
    </section>
  );
}
