// 옵션 페이지의 일반 설정 (PLAN.md 9.4, 9.5, 3.11): 켜짐 두 스위치, 파일명 길이, 논문 저장 폴더, Crossref, 테마.
// 화면 언어(uiLocale)는 다국어(4.12) 전까지 보이지 않는다.
import { useId, useState } from 'react';
import { MAX_FILENAME_LENGTH, type Settings } from '../../core/config/settings';
import { cacheTheme, type ThemeSetting } from '../theme';
import { Switch } from '../popup/parts';

const THEMES: Array<[ThemeSetting, string]> = [
  ['system', '시스템 설정 따르기'],
  ['light', '밝게'],
  ['dark', '어둡게'],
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
      ? `${MAX_FILENAME_LENGTH.min}~${MAX_FILENAME_LENGTH.max} 사이의 정수로 적어 주세요.`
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
        <h2 className="text-sm font-semibold text-text">켜기·끄기</h2>
        <Switch
          label="논문 PDF 이름 자동으로 바꾸기"
          checked={settings.enabled.paper}
          onChange={(paper) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, paper } })}
        />
        <Switch
          label="보고서 PDF 이름 자동으로 바꾸기"
          checked={settings.enabled.report}
          onChange={(report) => onSettingsChange({ ...settings, enabled: { ...settings.enabled, report } })}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-text">파일 이름</h2>
        <div className="flex flex-col gap-1">
          <label htmlFor={lengthId} className="text-sm font-medium text-text">
            파일 이름 최대 길이(글자)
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
            {lengthError ||
              '논문과 보고서에 함께 씁니다. macOS·리눅스에서는 한글이 길면 이보다 먼저 잘릴 수 있습니다(255바이트).'}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={folderId} className="text-sm font-medium text-text">
            논문 저장 폴더(다운로드 폴더 안)
          </label>
          <input
            id={folderId}
            value={folder}
            maxLength={200}
            placeholder="예: 논문/{year}"
            aria-describedby={`${folderId}-hint`}
            onChange={(event) => setFolder(event.target.value)}
            onBlur={commitFolder}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitFolder();
            }}
            className="rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text"
          />
          <p id={`${folderId}-hint`} className="text-xs text-text-muted">
            비우면 다운로드 폴더에 바로 저장합니다. {'{year}'}는 발행 연도로 바뀝니다(모르면 그 조각은 빠집니다).
          </p>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-text">서지 보강</h2>
        <div className="flex items-start gap-2">
          <input
            id={crossrefId}
            type="checkbox"
            checked={settings.useCrossref}
            onChange={(event) => onSettingsChange({ ...settings, useCrossref: event.target.checked })}
            className="mt-1"
          />
          <label htmlFor={crossrefId} className="text-sm text-text">
            DOI가 있는 논문은 Crossref에서 빠진 서지를 채우기
            <span className="block text-xs text-text-muted">
              켜면 논문의 DOI가 api.crossref.org로 전송됩니다(쿠키 없이). 페이지에서 읽은 값은 바꾸지 않고 빈 칸만
              채웁니다.
            </span>
          </label>
        </div>
      </section>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-semibold text-text">화면 테마</legend>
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
            {label}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
