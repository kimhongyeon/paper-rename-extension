import { browser } from 'wxt/browser';
import { ACTION_STATE, actionTitle } from '../config/app';
import { enabledFrom, gateKeys, touchesGate } from '../config/enabled-gate';
import { CONTENT_SCRIPT_FILE } from '../sites/allowed-registration';
import { ALLOWED_SITES_KEY } from '../sites/allowed-sites';
import { builtinSite, siteDisabled } from '../sites/site-preferences';
import { allowedSitePatterns, normalizeAllowedSites, type AllowedSite } from '../sites/site-policy';
import { allowedEntryForUrl } from '../ui/site-access';

export function badgeFor(url: string | undefined, items: Record<string, unknown>, granted: AllowedSite[]) {
  const site = builtinSite(url, granted);
  const side = site?.kind ?? (allowedEntryForUrl(url, granted)?.kind === 'site' ? 'paper' : undefined);
  if (!side) return !enabledFrom(items, 'paper') && !enabledFrom(items, 'report') ? 'OFF' : '';
  return enabledFrom(items, side) && !siteDisabled(url, items, granted) ? 'ON' : 'OFF';
}

// 탭 접근 권한이 없는 페이지에서는 URL이 비어 있다. 이전 사이트의 배지를 지운다.
export function startSiteControls() {
  const pending = new Map<number, symbol>();
  let items: Record<string, unknown> = {};
  const keys = [...new Set([...gateKeys('paper'), ...gateKeys('report'), ALLOWED_SITES_KEY])];
  // 다운로드는 설정만 기다린다. 다른 사이트들의 권한 확인은 배지에만 필요하다.
  let revision = 0;
  const load = () => {
    const current = ++revision;
    const settings = browser.storage.sync
      .get(keys)
      .then((values) => {
        if (current === revision) items = values;
        return values;
      })
      .catch(() => items);
    const granted = settings.then(async (values) => {
      const sites = normalizeAllowedSites(values[ALLOWED_SITES_KEY]);
      const allowed = await Promise.all(
        sites.map((site) =>
          browser.permissions.contains({ origins: allowedSitePatterns(site.origin) }).catch(() => false),
        ),
      );
      return sites.filter((_, i) => allowed[i]);
    });
    return { settings, granted };
  };
  let config = load();
  const update = async (tabId: number) => {
    const request = Symbol();
    pending.set(tabId, request);
    try {
      const [tab, values, sites] = await Promise.all([browser.tabs.get(tabId), config.settings, config.granted]);
      if (pending.get(tabId) !== request) return;
      const text = badgeFor(tab.url, values, sites);
      await Promise.all([
        browser.action.setBadgeText({ tabId, text }),
        browser.action.setBadgeBackgroundColor({
          tabId,
          color: text === 'ON' ? ACTION_STATE.ON_BADGE_COLOR : ACTION_STATE.OFF_BADGE_COLOR,
        }),
        browser.action.setTitle({ tabId, title: actionTitle(text === 'OFF') }),
      ]);
    } catch {
      // 갱신 중 닫힌 탭은 무시한다.
    } finally {
      if (pending.get(tabId) === request) pending.delete(tabId);
    }
  };
  const all = () => {
    void browser.tabs
      .query({})
      .then((tabs) => {
        for (const tab of tabs) if (tab.id !== undefined) void update(tab.id);
      })
      .catch(() => undefined);
  };
  const refresh = () => {
    config = load();
    all();
  };
  // Manifest scripts only run on navigation. Connect existing documents without
  // refreshing them; the content entrypoint guards against duplicate listeners.
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason !== 'install' && reason !== 'update') return;
    void Promise.all([browser.tabs.query({ discarded: false }), config.settings, config.granted])
      .then(([tabs, values, granted]) => {
        for (const tab of tabs) {
          if (tab.id === undefined || badgeFor(tab.url, values, granted) !== 'ON') continue;
          void browser.scripting
            .executeScript({ target: { tabId: tab.id, allFrames: true }, files: [`/${CONTENT_SCRIPT_FILE}`] })
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
  });
  browser.tabs.onUpdated.addListener((id, change) => {
    if (change.status || change.url) void update(id);
  });
  browser.tabs.onActivated.addListener(({ tabId }) => void update(tabId));
  browser.storage.onChanged.addListener((changes, area) => {
    if (
      area === 'sync' &&
      (changes[ALLOWED_SITES_KEY] || touchesGate(changes, 'paper') || touchesGate(changes, 'report'))
    )
      refresh();
  });
  browser.permissions.onAdded.addListener(refresh);
  browser.permissions.onRemoved.addListener(refresh);
  all();
  return {
    allowed: async (url: string) => allowedEntryForUrl(url, await config.granted)?.kind === 'site',
    disabled: (url: unknown) => siteDisabled(url, items),
    async skip(item: { url?: string; finalUrl?: string; referrer?: string }) {
      const values = await config.settings;
      return [item.url, item.finalUrl, item.referrer].some((url) => siteDisabled(url, values));
    },
  };
}
