// 옵션 페이지의 일반 설정 (PLAN.md 9.4, 9.5, 3.11): 켜짐 두 스위치, 파일명 길이, 논문 저장 폴더, Crossref, 테마,
// 크롬 내장 AI 모델 상태·내려받기(5.2. LLM 연결 화면 전체는 5.10).
// 화면 언어(uiLocale)는 보이지 않는다: 화면 언어는 브라우저 언어를 따르고 browser.i18n은 언어를 고를 수 없다(4.12).
import { useId, useState } from 'react';
import { MAX_FILENAME_LENGTH, type Settings } from '../../core/config/settings';
import { cacheTheme, type ThemeSetting } from '../theme';
import { Switch } from '../popup/parts';
import { t } from '../i18n';
import { BuiltinModelSection } from '../llm/BuiltinModelSection';

const THEMES: Array<[ThemeSetting, string]> = [
  ['system', 'options.general.themeSystem'],
  ['light', 'options.general.themeLight'],
  ['dark', 'options.general.themeDark'],
];

export function GeneralPanel({
  settings,
  onSettingsChange,
}: {
  settings: Settings;
  onSettingsChange: (next: Settings) => void;
}) {
  const lengthId = useId();
  const folderId = useId();
  const crossrefId = useId();
  const [lengthText, setLengthText] = useState(String(settings.maxFilenameLength));
  const [folder, setFolder] = useState(settings.downloadFolder);
  const lengthValue = Number(lengthText);
  const lengthError =
    !Number.isInteger(lengthValue) || lengthValue < MAX_FILENAME_LENGTH.min || lengthValue > MAX_FILENAME_LENGTH.max
      ? t('options.general.lengthError', { min: MAX_FILENAME_LENGTH.min, max: MAX_FILENAME_LENGTH.max })
      : '';

  const commitLength = () => {
    if (!lengthError && lengthValue !== settings.maxFilenameLength)
      onSettingsChange({ ...settings, maxFilenameLength: lengthValue });
  };
  const commitFolder = () => {
    const next = folder.trim().slice(0, 200);
    setFolder(next);
    if (next !== settings.downloadFolder) onSettingsChange({ ...settings, downloadFolder: next });
  };

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-text">{t('options.general.onOff')}</h2>
        <Switch
          label={t('popup.paper.switchLabel')}
          checked={settings.enabled.paper}
          onChange={(paper) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, paper } })}
        />
        <Switch
          label={t('popup.report.switchLabel')}
          checked={settings.enabled.report}
          onChange={(report) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, report } })}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-text">{t('options.general.filename')}</h2>
        <div className="flex flex-col gap-1">
          <label htmlFor={lengthId} className="text-sm font-medium text-text">
            {t('options.general.maxLength')}
          </label>
          <input
            id={lengthId}
            type="number"
            min={MAX_FILENAME_LENGTH.min}
            max={MAX_FILENAME_LENGTH.max}
            value={lengthText}
            aria-invalid={lengthError ? true : undefined}
            aria-describedby={`${lengthId}-hint`}
            onChange={(event) => setLengthText(event.target.value)}
            onBlur={commitLength}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitLength();
            }}
            className="w-28 rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text aria-invalid:border-danger"
          />
          <p id={`${lengthId}-hint`} className={`text-xs ${lengthError ? 'text-danger' : 'text-text-muted'}`}>
            {lengthError || t('options.general.lengthHint')}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={folderId} className="text-sm font-medium text-text">
            {t('options.general.folder')}
          </label>
          <input
            id={folderId}
            value={folder}
            maxLength={200}
            placeholder={t('options.general.folderPlaceholder', { year: '{year}' })}
            aria-describedby={`${folderId}-hint`}
            onChange={(event) => setFolder(event.target.value)}
            onBlur={commitFolder}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitFolder();
            }}
            className="rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text"
          />
          <p id={`${folderId}-hint`} className="text-xs text-text-muted">
            {t('options.general.folderHint', { year: '{year}' })}
          </p>
        </div>
      </section>

      <BuiltinModelSection />

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-text">{t('options.general.enrich')}</h2>
        <div className="flex items-start gap-2">
          <input
            id={crossrefId}
            type="checkbox"
            checked={settings.useCrossref}
            onChange={(event) => onSettingsChange({ ...settings, useCrossref: event.target.checked })}
            className="mt-1"
          />
          <label htmlFor={crossrefId} className="text-sm text-text">
            {t('options.general.crossref')}
            <span className="block text-xs text-text-muted">{t('options.general.crossrefHint')}</span>
          </label>
        </div>
      </section>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-semibold text-text">{t('options.general.theme')}</legend>
        {THEMES.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-sm text-text">
            <input
              type="radio"
              name="theme"
              value={value}
              checked={settings.theme === value}
              onChange={() => {
                cacheTheme(value);
                onSettingsChange({ ...settings, theme: value });
              }}
            />
            {t(label as never)}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
