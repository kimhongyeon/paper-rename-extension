// 팝업의 작은 조각들 (PLAN.md 9.5, 3.10): 켜짐 스위치, 프리셋 고르기, 복사할 수 있는 결과 칸, 출처 표시, 알림 줄.
import { Icon } from '../components/Icon';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Template } from '../../core/format/template';
import type { DisplaySource } from '../../core/match/user-edits';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { presetDisplayName } from '../preset-names';

export function Switch({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-text">
          {label}
        </label>
        {description ? <p className="text-xs text-text-muted">{description}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${checked ? 'bg-primary' : 'bg-border-strong'}`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-4 w-4 rounded-full bg-surface-raised shadow transition-transform ${checked ? 'translate-x-[18px]' : 'translate-x-0.5'}`}
        />
      </button>
    </div>
  );
}

export function PresetSelect({
  label,
  value,
  builtin,
  user,
  onChange,
}: {
  label: string;
  value: string;
  builtin: readonly Template[];
  user: readonly Template[];
  onChange: (id: string) => void;
}) {
  const id = useId();
  const known = builtin.some((preset) => preset.id === value) || user.some((preset) => preset.id === value);
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="shrink-0 text-sm font-medium text-text">
        {label}
      </label>
      <select
        id={id}
        value={known ? value : (builtin[0]?.id ?? '')}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus"
      >
        <optgroup label={t('common.builtinPresets')}>
          {builtin.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {presetDisplayName(preset)}
            </option>
          ))}
        </optgroup>
        {user.length ? (
          <optgroup label={t('common.myPresets')}>
            {user.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
    </div>
  );
}

/** 결과 한 칸(읽기 전용)과 복사 단추 */
export function OutputField({
  label,
  value,
  onCopy,
  rows = 1,
  placeholder,
}: {
  label: string;
  value: string;
  onCopy: () => void;
  rows?: number;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="output-field flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-semibold text-text">
          <Icon name={label === t('common.citation') ? 'quote' : 'paper'} size={15} />
          {label}
        </label>
        <Button size="sm" variant="ghost" onClick={onCopy} disabled={!value}>
          <Icon name="copy" size={14} />
          {t('common.copy')}
        </Button>
      </div>
      <textarea
        id={id}
        readOnly
        rows={rows}
        value={value}
        placeholder={placeholder}
        className="resize-none rounded-md border border-border bg-surface-sunken px-2 py-1.5 text-sm break-all text-text"
      />
    </div>
  );
}

const SOURCE_TONE: Record<DisplaySource, string> = {
  page: 'text-text-muted',
  crossref: 'text-accent',
  llm: 'text-danger',
  user: 'text-primary',
};

/** 사이트가 줄여 보여 일부만 읽은 값(4.8, 구글 스칼라의 "…"): 확인을 맡긴다 */
export function TruncatedBadge() {
  return (
    <span className="text-[11px] text-danger" title={t('popup.truncatedTitle')}>
      {t('popup.truncated')}
    </span>
  );
}

export function SourceBadge({ source, siteName }: { source?: DisplaySource; siteName?: string }) {
  if (!source) return null;
  const text =
    source === 'user'
      ? t('popup.sourceUser')
      : source === 'crossref'
        ? 'Crossref'
        : source === 'llm'
          ? t('popup.sourceLlm')
          : siteName && siteName !== 'unknown'
            ? siteName
            : t('popup.sourcePage');
  return (
    <span
      className={`rounded bg-surface-sunken px-1 text-[11px] ${SOURCE_TONE[source]}`}
      title={t('popup.sourceTitle')}
    >
      {text}
    </span>
  );
}

/** 잠깐 보였다 사라지는 알림. 화면 읽기 프로그램에도 읽힌다. */
export function useStatus(): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const show = useCallback((next: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(next);
    timer.current = setTimeout(() => setMessage(''), 2000);
  }, []);
  const node = (
    <p role="status" aria-live="polite" className="popup-status text-xs">
      {message}
    </p>
  );
  return [node, show];
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div
      className={`popup-notice rounded-md border px-3 py-2 text-xs ${tone === 'warn' ? 'border-accent bg-accent-soft text-text' : 'border-border bg-surface-sunken text-text-muted'}`}
    >
      {children}
    </div>
  );
}
