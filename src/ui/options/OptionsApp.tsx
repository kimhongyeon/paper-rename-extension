// 옵션 페이지 (PLAN.md 9.5, 3.11): 양식(프리셋 편집기)·일반·사이트 세 탭. legacy 보고서 설정 화면을 대신한다.
// LLM·폴더 정리 탭은 그 기능이 생길 때(5·6단계) 더한다.
import { useCallback, useEffect, useState } from 'react';
import { settingsItem, type Settings } from '../../core/config/settings';
import { Tabs } from '../components/Tabs';
import { useStorageItem } from '../hooks/use-storage-item';
import { ensureSettings } from '../popup/App';
import { SitePanel } from '../popup/SitePanel';
import { useTheme } from '../theme';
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
      label="설정"
      value={tab}
      onChange={(id) => setTab(id as TabId)}
      items={[
        { id: 'presets', label: '양식', panel: <PresetEditor settings={settings} onSettingsChange={change} /> },
        {
          id: 'general',
          label: '일반',
          // 다른 화면(팝업)에서 바뀐 값을 입력칸이 따라가게 값이 바뀌면 새로 그린다.
          panel: (
            <GeneralPanel
              key={`${settings.maxFilenameLength}|${settings.downloadFolder}`}
              settings={settings}
              onSettingsChange={change}
            />
          ),
        },
        { id: 'sites', label: '사이트', panel: <SitePanel tab={{}} mode="options" /> },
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
        <h1 className="text-lg font-semibold text-text">논문·보고서 PDF 인용식 파일명 설정</h1>
        <p className="text-sm text-text-muted">
          다운로드 이름의 양식을 고르거나 만들고, 자동 이름 바꾸기와 허용 사이트를 정합니다.
        </p>
      </header>
      {ready ? <Ready /> : <p className="text-sm text-text-muted">불러오는 중…</p>}
    </main>
  );
}
