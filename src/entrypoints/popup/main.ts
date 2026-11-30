import { browser } from 'wxt/browser';
import { ALLOWED_SITES_KEY } from '../../core/sites/allowed-sites';
import { applyAllowGrant, recordAllowIntent, type RegistrationApi } from '../../core/sites/allowed-registration';
import {
  allowedSitePatterns,
  normalizeAllowedSites,
  type AllowedSite,
  type AllowedSiteKind,
} from '../../core/sites/site-policy';
import { defaultPanelFor, type PopupPanel } from '../../core/ui/popup-panel';
import { siteAccessFor, type SiteAccess } from '../../core/ui/site-access';

type ShellPanel = PopupPanel | 'site';

// 보고서 화면은 원본처럼 옵션 페이지를 팝업 모드로 연다.
const PANEL_URLS: Record<PopupPanel, string> = {
  paper: browser.runtime.getURL('/paper-panel.html'),
  report: `${browser.runtime.getURL('/options.html')}?mode=popup`,
};

const tabs = [...document.querySelectorAll<HTMLButtonElement>('.panel-tabs button')];
const frames = [...document.querySelectorAll<HTMLIFrameElement>('.panel-frame')];
const sitePanel = document.querySelector<HTMLElement>('.site-panel')!;
const siteTab = tabs.find((tab) => tab.dataset.panel === 'site')!;

function show(panel: ShellPanel): void {
  document.body.dataset.panel = panel;
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.panel === panel));
  for (const frame of frames) {
    const active = frame.dataset.panel === panel;
    // 처음 열 때만 불러온다. 다른 탭으로 갔다 와도 입력 상태가 남는다.
    if (active && !frame.getAttribute('src')) frame.src = PANEL_URLS[frame.dataset.panel as PopupPanel];
    frame.hidden = !active;
  }
  sitePanel.hidden = panel !== 'site';
}

for (const tab of tabs) {
  tab.addEventListener('click', () => show(tab.dataset.panel as ShellPanel));
}

// ── 사이트 탭 (PLAN.md S8.3) ──

let activeTab: { id?: number; url?: string } = {};

async function readSites(): Promise<AllowedSite[]> {
  const items = await browser.storage.sync.get(ALLOWED_SITES_KEY);
  return normalizeAllowedSites(items[ALLOWED_SITES_KEY]);
}

async function grantedMap(sites: AllowedSite[]): Promise<Map<string, boolean>> {
  const entries = await Promise.all(
    sites.map(
      async (site) =>
        [
          site.origin,
          await browser.permissions.contains({ origins: allowedSitePatterns(site.origin) }).catch(() => false),
        ] as const,
    ),
  );
  return new Map(entries);
}

/**
 * 허용 창을 띄운다. 클릭 핸들러 안에서 기다리는 일 없이 바로 permissions.request를 불러야 한다(사용자 동작).
 * 허용 창이 뜨면 팝업이 닫힐 수 있어, 목록·등록·주입은 백그라운드가 permissions.onAdded에서 의도를 보고 한다.
 */
function requestAllow(origin: string, kind: AllowedSiteKind): void {
  const api = browser as unknown as RegistrationApi;
  const grant = { origin, kind, tabId: activeTab.id };
  void recordAllowIntent(api, grant);
  browser.permissions
    .request({ origins: allowedSitePatterns(origin) })
    // 이미 권한이 있었으면 허용 창도 onAdded도 없다. 팝업이 열려 있는 이 경우에는 여기서 마무리한다.
    .then((granted) => (granted ? applyAllowGrant(api, grant) : undefined))
    .then(() => renderSitePanel())
    .catch(() => undefined);
}

async function removeSite(site: AllowedSite): Promise<void> {
  const sites = await readSites();
  await browser.storage.sync.set({ [ALLOWED_SITES_KEY]: sites.filter((s) => s.origin !== site.origin) });
  await browser.permissions.remove({ origins: allowedSitePatterns(site.origin) }).catch(() => false);
  await renderSitePanel();
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text: string, onClick: () => void, primary = false): HTMLButtonElement {
  const node = el('button', text, primary ? 'primary' : undefined);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

const KIND_LABEL: Record<AllowedSiteKind, string> = { site: '사이트', proxy: '학교 프록시' };

function currentSiteSection(access: SiteAccess, host: string): HTMLElement {
  const section = el('div', undefined, 'site-current');
  section.append(el('h2', access.state === 'unsupported' || !host ? '현재 탭' : host));
  switch (access.state) {
    case 'unsupported':
      section.append(el('p', '웹 페이지가 아니라 이 탭에서는 쓸 수 없습니다.'));
      break;
    case 'registered':
      section.append(el('p', '기본으로 지원하는 사이트입니다. 따로 허용하지 않아도 자동으로 이름을 바꿉니다.'));
      break;
    case 'allowed':
      section.append(
        el('p', `허용한 ${KIND_LABEL[access.entry!.kind]}입니다(${access.entry!.origin}). 자동으로 이름을 바꿉니다.`),
        button('허용 해제', () => void removeSite(access.entry!)),
      );
      break;
    case 'needs-device-permission':
      section.append(
        el('p', `다른 기기에서 허용한 ${KIND_LABEL[access.entry!.kind]}입니다. 이 기기에서도 허용해야 동작합니다.`),
        button('이 기기에서 허용', () => requestAllow(access.entry!.origin, access.entry!.kind), true),
      );
      break;
    case 'not-allowed':
      section.append(
        el(
          'p',
          '지원 목록에 없는 사이트입니다. 허용하면 이 사이트에서 받은 논문도 자동으로 이름을 바꿉니다. 허용하지 않아도 논문 탭에서 서지 확인·복사는 됩니다.',
        ),
      );
      if (access.siteOrigin)
        section.append(
          button('이 사이트에서 자동으로 이름 바꾸기', () => requestAllow(access.siteOrigin!, 'site'), true),
        );
      if (access.proxyOrigin)
        section.append(
          button(`학교 프록시로 허용 (${access.proxyOrigin.replace(/^https?:\/\//, '')} 전체)`, () =>
            requestAllow(access.proxyOrigin!, 'proxy'),
          ),
        );
      break;
  }
  return section;
}

function allowedListSection(sites: AllowedSite[], granted: Map<string, boolean>): HTMLElement {
  const section = el('div', undefined, 'site-list');
  section.append(el('h3', '허용한 사이트'));
  if (!sites.length) {
    section.append(el('p', '아직 없습니다.', 'muted'));
    return section;
  }
  const list = el('ul');
  for (const site of sites) {
    const item = el('li');
    const ok = granted.get(site.origin) === true;
    item.append(
      el('span', site.origin.replace(/^https:\/\//, ''), 'origin'),
      el('span', `${KIND_LABEL[site.kind]}${ok ? '' : ' · 이 기기에서 허용 필요'}`, ok ? 'kind' : 'kind warn'),
    );
    if (!ok) item.append(button('허용', () => requestAllow(site.origin, site.kind)));
    item.append(button('해제', () => void removeSite(site)));
    list.append(item);
  }
  section.append(list);
  return section;
}

async function renderSitePanel(): Promise<SiteAccess> {
  const sites = await readSites().catch(() => []);
  const granted = await grantedMap(sites);
  const access = siteAccessFor(activeTab.url, sites, (origin) => granted.get(origin) === true);
  const host = (() => {
    try {
      return activeTab.url ? new URL(activeTab.url).host : '';
    } catch {
      return '';
    }
  })();
  sitePanel.replaceChildren(currentSiteSection(access, host), allowedListSection(sites, granted));
  // 사용자가 정할 일이 있으면 탭에 표시한다.
  siteTab.textContent =
    access.state === 'not-allowed' || access.state === 'needs-device-permission' ? '사이트 •' : '사이트';
  return access;
}

async function start(): Promise<void> {
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    activeTab = { id: active?.id, url: active?.url };
  } catch {
    // 탭 정보를 못 읽으면 논문 화면으로 연다.
  }
  show(defaultPanelFor(activeTab.url));
  void renderSitePanel();
}

void start();
