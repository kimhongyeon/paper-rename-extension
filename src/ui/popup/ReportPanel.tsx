// 팝업의 보고서 화면 (PLAN.md 9.5, 3.10): 현재 탭의 보고서 정보 → 다운로드 이름 미리보기 → 인용문 복사.
// 켜짐 스위치와 프리셋 고르기. 보고서 정보는 아직 고칠 수 없다(보고서 다운로드는 첨부 파일마다 따로 정보를 담아
// 논문처럼 한 열쇠로 덮어쓸 수 없다. PLAN.md 3.10 결과의 차이 참고).
import { useEffect, useMemo, useState } from 'react';
import type { Settings } from '../../core/config/settings';
import { renderReportCitation } from '../../core/format/render';
import type { Template } from '../../core/format/template';
import type { ActiveTab, PopupApi } from './api';
import {
  cleanReportValue,
  filenameByteLimit,
  presetChoices,
  REPORT_FIELDS,
  reportFieldLabel,
  reportFilenamePreview,
  resolvePreset,
  type ReportMeta,
} from './format';
import { Notice, OutputField, PresetSelect, Switch, useStatus } from './parts';
import { t } from '../i18n';

export interface ReportPanelProps {
  api: PopupApi;
  tab: ActiveTab;
  settings: Settings;
  onSettingsChange: (next: Settings) => void;
  userPresets: readonly Template[];
}

export function ReportPanel({ api, tab, settings, onSettingsChange, userPresets }: ReportPanelProps) {
  const [meta, setMeta] = useState<ReportMeta | null | undefined>(undefined);
  const [status, showStatus] = useStatus();

  useEffect(() => {
    let active = true;
    void api.reportInfo(tab).then((loaded) => {
      if (active) setMeta(loaded);
    });
    return () => {
      active = false;
    };
  }, [api, tab]);

  const preset = resolvePreset('report', settings.activePreset.report, userPresets);
  const choices = presetChoices('report', userPresets);
  const preview = useMemo(
    () => (meta ? reportFilenamePreview(meta, preset, settings, filenameByteLimit()) : ''),
    [meta, preset, settings],
  );
  const citation = useMemo(
    () =>
      meta
        ? renderReportCitation({
            agency: cleanReportValue(meta.agency),
            year: cleanReportValue(meta.year),
            reportTitle: cleanReportValue(meta.reportTitle),
          })
        : '',
    [meta],
  );

  const copy = async (text: string, what: string) => {
    showStatus((await api.copyText(text)) ? t('common.copied', { what }) : t('common.copyFailed'));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="popup-controls flex flex-col gap-2.5">
        {' '}
        <Switch
          label={t('popup.report.switchLabel')}
          checked={settings.enabled.report}
          onChange={(next) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, report: next } })}
          description={settings.enabled.report ? undefined : t('popup.report.switchOff')}
        />
        <PresetSelect
          label={t('common.presetLabel')}
          value={settings.activePreset.report}
          builtin={choices.builtin}
          user={choices.user}
          onChange={(id) => onSettingsChange({ ...settings, activePreset: { ...settings.activePreset, report: id } })}
        />
      </div>

      {meta === undefined ? (
        <p className="text-sm text-text-muted">{t('popup.report.reading')}</p>
      ) : meta === null ? (
        <Notice>{t('popup.report.notReport')}</Notice>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {REPORT_FIELDS.map((key) => {
            const value = cleanReportValue(meta[key]);
            return value ? (
              <div key={key} className="contents">
                <dt className="text-xs font-medium text-text-muted">{reportFieldLabel(key)}</dt>
                <dd className="break-all text-text">{value}</dd>
              </div>
            ) : null;
          })}
        </dl>
      )}

      <OutputField
        label={t('common.downloadName')}
        value={preview}
        onCopy={() => void copy(preview, t('common.nameWord'))}
        rows={2}
      />
      <OutputField
        label={t('common.citation')}
        value={citation}
        onCopy={() => void copy(citation, t('common.citation'))}
        rows={2}
      />
      {status}
    </div>
  );
}
