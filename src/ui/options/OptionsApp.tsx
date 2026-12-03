// 옵션 페이지 (PLAN.md 9.5, 3.11): 양식(프리셋 편집기)·일반·사이트 세 탭. legacy 보고서 설정 화면을 대신한다.
// LLM·폴더 정리 탭은 그 기능이 생길 때(5·6단계) 더한다.
import { useCallback, useEffect, useState } from 'react';
import { settingsItem, type Settings } from '../../core/config/settings';
import { Tabs } from '../components/Tabs';
import { useStorageItem } from '../hooks/use-storage-item';
import { ensureSettings } from '../popup/App';
import { SitePanel } from '../popup/SitePanel';
import { LearnedSites } from './LearnedSites';
import { useTheme } from '../theme';
import { t } from '../i18n';
import { GeneralPanel } from './GeneralPanel';
import { PresetEditor } from './PresetEditor';

type TabId = 'presets' | 'general' | 'sites';

function Ready() {
  const { value: settings, ready, setValue } = useStorageItem(settingsItem);
  const [tab, setTab] = useState<TabId>(() =>
    location.hash === '#sites' ? 'sites' : location.hash === '#general' ? 'general' : 'presets',
  );
  const change = useCallback((next: Settings) => void setValue(next), [setValue]);
  if (!ready) return null;
  return (
    <Tabs
      label={t('options.tabs')}
      value={tab}
      onChange={(id) => setTab(id as TabId)}
      items={[
        {
          id: 'presets',
          label: t('options.tabPresets'),
          panel: <PresetEditor settings={settings} onSettingsChange={change} />,
        },
        {
          id: 'general',
          label: t('options.tabGeneral'),
          // 다른 화면(팝업)에서 바뀐 값을 입력칸이 따라가게 값이 바뀌면 새로 그린다.
          panel: (
            <GeneralPanel
              key={`${settings.maxFilenameLength}|${settings.downloadFolder}`}
              settings={settings}
              onSettingsChange={change}
            />
          ),
        },
        {
          id: 'sites',
          label: t('options.tabSites'),
          // 5.5: 허용한 사이트 아래에 학습한 사이트(읽기 규칙)
          panel: (
            <div className="flex flex-col gap-6">
              <SitePanel tab={{}} mode="options" />
              <LearnedSites />
            </div>
          ),
        },
      ]}
    />
  );
}

export function OptionsApp() {
  useTheme();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void ensureSettings().then(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6">
      <header>
        <h1 className="text-lg font-semibold text-text">{t('optionsTitle')}</h1>
        <p className="text-sm text-text-muted">{t('options.intro')}</p>
      </header>
      {ready ? <Ready /> : <p className="text-sm text-text-muted">{t('common.loading')}</p>}
    </main>
  );
}
