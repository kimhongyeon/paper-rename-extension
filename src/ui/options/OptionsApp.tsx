// 옵션 페이지 (PLAN.md 9.5, 3.11): 양식(프리셋 편집기)·일반·사이트 세 탭. legacy 보고서 설정 화면을 대신한다.
// 5.10: AI 탭(내장·외부 모델, 키 보관소). 6.2: 폴더 정리 탭(정리할 폴더 고르기·권한).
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
import { AiPanel } from './AiPanel';
import { LibraryPanel } from './LibraryPanel';
import { PresetEditor } from './PresetEditor';

type TabId = 'presets' | 'general' | 'ai' | 'library' | 'sites';

function Ready() {
  const { value: settings, ready, setValue } = useStorageItem(settingsItem);
  const [tab, setTab] = useState<TabId>(() =>
    location.hash === '#sites'
      ? 'sites'
      : location.hash === '#general'
        ? 'general'
        : location.hash === '#ai'
          ? 'ai'
          : location.hash === '#library'
            ? 'library'
            : 'presets',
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
          icon: 'presets',
          label: t('options.tabPresets'),
          panel: <PresetEditor settings={settings} onSettingsChange={change} />,
        },
        {
          id: 'general',
          icon: 'general',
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
        // 5.10: 내장 모델·외부 모델 연결·키 보관소(일반 탭에 있던 내장 모델 칸을 옮겼다)
        { id: 'ai', icon: 'ai', label: t('options.tabAi'), panel: <AiPanel /> },
        { id: 'library', icon: 'library', label: t('options.tabLibrary'), panel: <LibraryPanel /> },
        {
          id: 'sites',
          icon: 'sites',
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
    <main className="options-shell mx-auto max-w-6xl px-4 pb-10 sm:px-7">
      <header className="brand flex items-center gap-4">
        <img src="/icons/icon-128.png" width="48" height="48" alt="" />
        <div>
          <h1 className="text-xl font-bold tracking-tight text-text sm:text-2xl">{t('optionsTitle')}</h1>
          <p className="mt-1 text-sm text-text-muted">{t('options.intro')}</p>
        </div>
      </header>
      {ready ? <Ready /> : <p className="text-sm text-text-muted">{t('common.loading')}</p>}
    </main>
  );
}
