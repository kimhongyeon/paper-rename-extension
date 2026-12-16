// 통합 팝업 (PLAN.md 9.5, 3.10). 논문·보고서·사이트 세 탭. 1단계의 iframe 껍데기(legacy 화면 둘)를 대신한다.
// 설정은 통합 설정(sync:settings) 하나를 읽고 쓴다. 통합 설정이 아직 없으면(업데이트 직후 백그라운드의 마이그레이션보다
// 팝업이 먼저 열린 경우) 먼저 마이그레이션해 옛 설정을 덮어쓰지 않게 한다.
import { Icon } from '../components/Icon';
import { OrganizerNotice } from './OrganizerNotice';
import { useCallback, useEffect, useRef, useState } from 'react';
import { storage } from 'wxt/utils/storage';
import { migrateLegacySettings } from '../../core/config/migrate-legacy';
import { parseSettings, SETTINGS_KEY, settingsItem, type Settings } from '../../core/config/settings';
import { useUserPresets } from '../hooks/use-user-presets';
import { defaultPanelFor } from '../../core/ui/popup-panel';
import type { SiteAccess } from '../../core/ui/site-access';
import { Tabs } from '../components/Tabs';
import { useStorageItem } from '../hooks/use-storage-item';
import { useTheme } from '../theme';
import type { ActiveTab, PopupApi } from './api';
import { PaperPanel } from './PaperPanel';
import { ReportPanel } from './ReportPanel';
import { readSiteState, SitePanel, siteNeedsAttention } from './SitePanel';
import { t } from '../i18n';

type PanelId = 'paper' | 'report' | 'site';

/** 닫히는 중인 팝업에는 스크롤할 요소가 없을 수 있다. */
export function resetPopupScroll(viewport: HTMLElement | null): void {
  if (viewport) viewport.scrollTop = 0;
}

/** 통합 설정이 있는지 확인하고, 없으면 옛 키에서 만든다. */
export async function ensureSettings(): Promise<void> {
  if (parseSettings(await storage.getItem(SETTINGS_KEY))) return;
  await migrateLegacySettings().catch(() => undefined);
}

/** 6.9(D18): 자동 보정이 켜져 있는데 폴더 권한이 없으면 맨 위에 알린다 */
function AutoFixBanner({ api }: { api: PopupApi }) {
  const [alert, setAlert] = useState<{ skipped: number } | null>(null);
  useEffect(() => {
    let active = true;
    void api
      .autoFixAlert?.()
      .then((next) => {
        if (active) setAlert(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);
  if (!alert) return null;
  return (
    <div
      role="alert"
      data-autofix-banner
      className="flex flex-col gap-1 rounded border border-danger p-2 text-xs text-text"
    >
      <p>{t('popup.autoFix.permission')}</p>
      {alert.skipped ? <p className="text-text-muted">{t('popup.autoFix.skipped', { count: alert.skipped })}</p> : null}
      <button
        type="button"
        onClick={() => (api.openLibrary ? api.openLibrary() : api.openOptions())}
        className="self-start text-primary underline hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-focus"
      >
        {t('popup.autoFix.open')}
      </button>
    </div>
  );
}

function Ready({ api, tab, onTabChange }: { api: PopupApi; tab: ActiveTab; onTabChange: () => void }) {
  const { value: settings, ready, setValue } = useStorageItem(settingsItem);
  const { userPresets } = useUserPresets();
  const [panel, setPanel] = useState<PanelId>(() => defaultPanelFor(tab.url));
  const [siteAccess, setSiteAccess] = useState<SiteAccess | null>(null);

  useEffect(() => {
    let active = true;
    // 사이트 탭을 열기 전에도 정할 일이 있으면 탭 이름에 표시한다.
    void readSiteState(tab)
      .then((state) => {
        if (active) setSiteAccess(state.access);
      })
      .catch(() => {
        if (active) setSiteAccess(null);
      });
    return () => {
      active = false;
    };
  }, [tab]);

  const change = useCallback((next: Settings) => void setValue(next), [setValue]);
  if (!ready) return null;

  const props = { api, tab, settings, onSettingsChange: change, userPresets };
  return (
    <Tabs
      label={t('popup.screens')}
      value={panel}
      onChange={(id) => {
        if (panel !== id) onTabChange();
        setPanel(id as PanelId);
      }}
      items={[
        { id: 'paper', label: t('popup.tabPaper'), panel: <PaperPanel {...props} /> },
        { id: 'report', label: t('popup.tabReport'), panel: <ReportPanel {...props} /> },
        {
          id: 'site',
          label: siteNeedsAttention(siteAccess) ? t('popup.tabSiteAttention') : t('popup.tabSite'),
          panel: <SitePanel tab={tab} onAccess={setSiteAccess} />,
        },
      ]}
    />
  );
}

export function App({ api }: { api: PopupApi }) {
  useTheme();
  const viewport = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<ActiveTab | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([api.activeTab(), ensureSettings()]).then(([current]) => {
      if (active) setTab(current);
    });
    return () => {
      active = false;
    };
  }, [api]);

  return (
    // 팝업 크기는 가로 400px, 세로 550px까지(9.5). 넘치면 안에서 스크롤한다.
    <div ref={viewport} className="popup-shell max-h-[550px] overflow-y-auto">
      <header className="brand flex items-center gap-2">
        <img src="/icons/icon-48.png" width="24" height="24" alt="" />
        <h1 className="flex-1 text-base font-semibold text-text" title={t('extName')}>
          {t('popup.title')}
        </h1>
        <button
          type="button"
          onClick={() => api.openOptions()}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-text-muted hover:bg-surface-sunken hover:text-primary focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="general" size={15} />
          {t('common.settings')}
        </button>
      </header>
      {api.openLibrary && <OrganizerNotice open={api.openLibrary} />}
      <AutoFixBanner api={api} />
      {tab ? (
        <Ready
          api={api}
          tab={tab}
          onTabChange={() => {
            resetPopupScroll(viewport.current);
          }}
        />
      ) : (
        <p className="text-sm text-text-muted">{t('common.loading')}</p>
      )}
    </div>
  );
}
