// 옵션 AI 탭의 "외부 AI 사용 한도"(PLAN.md 11.10, 6.6b): 최근 1시간·24시간 사용량과 한도, 제공자별 합계, 한도·보관 기간 고치기,
// 기록 지우기(두 단계 확인), 막혀 있으면 맨 위에 언제 다시 쓸 수 있는지.
// - 한도 칸을 비우면 제한 없음(호출 수는 비울 수 없다). 저장 전에 화면에서 먼저 검사하고, 백그라운드가 한 번 더 본다.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsageStatus } from '../../core/llm/usage/ledger';
import {
  checkUsageSettings,
  LIMIT_MAX_FACTOR,
  limitCeiling,
  limitFloor,
  OUTPUT_RESERVE,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  USAGE_METRICS,
  USAGE_WINDOWS,
  type SettingsProblem,
  type UsageLimitValues,
  type UsageMetric,
  type UsageSettings,
  type UsageWindow,
} from '../../core/llm/usage/limits';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { formatCount, metricLabel, quotaBlockMessage, windowLabel } from '../llm/usage';
import type { AiApi } from './ai-api';

type Draft = { limits: Record<UsageMetric, Record<UsageWindow, string>>; retention: string };

const inputClass =
  'w-28 rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus';

function toDraft(settings: UsageSettings): Draft {
  const limits = {} as Draft['limits'];
  for (const metric of USAGE_METRICS) {
    const row = settings.limits[metric];
    limits[metric] = { hour: row.hour === null ? '' : String(row.hour), day: row.day === null ? '' : String(row.day) };
  }
  return { limits, retention: String(settings.retentionDays) };
}

/** 빈 칸은 null(제한 없음), 숫자가 아니면 NaN(검사에서 걸린다) */
const parseCell = (value: string): number | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

function fromDraft(draft: Draft): UsageSettings {
  const limits = {} as UsageLimitValues;
  for (const metric of USAGE_METRICS)
    limits[metric] = { hour: parseCell(draft.limits[metric].hour), day: parseCell(draft.limits[metric].day) };
  return { limits, retentionDays: parseCell(draft.retention) ?? Number.NaN };
}

function problemText(problem: SettingsProblem): string {
  if ('retention' in problem)
    return t('options.ai.usage.badRetention', { min: RETENTION_MIN_DAYS, max: RETENTION_MAX_DAYS });
  return t('options.ai.usage.badLimit', {
    window: windowLabel(problem.window),
    metric: metricLabel(problem.metric),
    min: formatCount(limitFloor(problem.metric)),
    max: formatCount(limitCeiling(problem.metric, problem.window)),
  });
}

export function UsageLimitsSection({
  revision,
  api,
  providerLabel,
}: {
  revision: number;
  api: Pick<AiApi, 'usageStatus' | 'saveUsage' | 'clearUsage'>;
  providerLabel: (provider: string) => string;
}) {
  const [status, setStatus] = useState<UsageStatus | null | undefined>(undefined);
  const [edited, setDraft] = useState<Draft | null>(null);
  const draft = edited ?? (status ? toDraft(status.settings) : null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const requestSequence = useRef(0);

  const reload = useCallback(
    async (savedDraft?: Draft) => {
      const request = ++requestSequence.current;
      const next = await api.usageStatus();
      if (request !== requestSequence.current) return next;
      setStatus(next);
      if (next && savedDraft) setDraft((current) => (current === savedDraft ? null : current));
      return next;
    },
    [api],
  );

  useEffect(() => {
    const sequence = requestSequence;
    const request = ++sequence.current;
    void api.usageStatus().then((loaded) => {
      if (request !== sequence.current) return;
      setStatus(loaded);
    });
    return () => {
      sequence.current++;
    };
  }, [api, revision]);

  const save = async () => {
    if (!draft) return;
    const settings = fromDraft(draft);
    const problem = checkUsageSettings(settings);
    if (problem) return setMessage({ tone: 'error', text: problemText(problem) });
    setBusy(true);
    const result = await api.saveUsage(settings);
    setBusy(false);
    if (!result.ok)
      return setMessage({
        tone: 'error',
        text: result.problem ? problemText(result.problem) : t('options.ai.usage.loadFailed'),
      });
    setMessage({ tone: 'ok', text: t('options.ai.usage.saved') });
    await reload(draft);
  };

  const clear = async () => {
    setBusy(true);
    const result = await api.clearUsage();
    setBusy(false);
    setConfirmClear(false);
    setMessage(
      result.ok
        ? { tone: 'ok', text: t('options.ai.usage.cleared') }
        : { tone: 'error', text: t('options.ai.usage.loadFailed') },
    );
    await reload();
  };

  const setCell = (metric: UsageMetric, window: UsageWindow, value: string) =>
    setDraft(
      draft ? { ...draft, limits: { ...draft.limits, [metric]: { ...draft.limits[metric], [window]: value } } } : null,
    );
  const unlimited =
    draft !== null &&
    USAGE_METRICS.some((metric) => USAGE_WINDOWS.some((window) => draft.limits[metric][window].trim() === ''));
  const providers = status ? Object.entries(status.byProvider) : [];

  return (
    <section className="flex flex-col gap-2" data-section="usage" aria-labelledby="ai-usage-title">
      <h2 id="ai-usage-title" className="text-sm font-semibold text-text">
        {t('options.ai.usage.title')}
      </h2>
      {status?.block ? (
        <p role="alert" className="rounded-md border border-border p-2 text-sm text-danger" data-usage-block>
          {quotaBlockMessage(status.block)}
        </p>
      ) : null}
      <p className="text-xs text-text-muted">{t('options.ai.usage.intro')}</p>
      <p className="text-xs leading-relaxed text-text" data-notice="usage-tokens">
        {t('options.ai.usage.tokenNotice')}
      </p>
      {status === null ? <p className="text-sm text-danger">{t('options.ai.usage.loadFailed')}</p> : null}
      {status && draft ? (
        <>
          <table className="text-left text-xs text-text">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="p-1">{t('options.ai.usage.metric')}</th>
                {USAGE_WINDOWS.map((window) => (
                  <th key={window} className="p-1">
                    {windowLabel(window)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {USAGE_METRICS.map((metric) => (
                <tr key={metric} className="border-b border-border" data-metric={metric}>
                  <th className="p-1 font-normal">{metricLabel(metric)}</th>
                  {USAGE_WINDOWS.map((window) => (
                    <td key={window} className="p-1">
                      <div className="flex flex-col gap-1">
                        <span data-used>
                          {t('options.ai.usage.used', { used: formatCount(status.totals[window][metric]) })}
                        </span>
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={t('options.ai.usage.limitLabel', {
                            window: windowLabel(window),
                            metric: metricLabel(metric),
                          })}
                          value={draft.limits[metric][window]}
                          onChange={(event) => setCell(metric, window, event.target.value)}
                          className={inputClass}
                        />
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-text-muted">
            {t('options.ai.usage.rules', { min: formatCount(OUTPUT_RESERVE), factor: LIMIT_MAX_FACTOR })}
          </p>
          {unlimited ? (
            <p className="text-xs text-danger" data-usage-unlimited>
              {t('options.ai.usage.unlimitedWarning')}
            </p>
          ) : null}
          <label className="flex items-center gap-2 text-sm text-text">
            {t('options.ai.usage.retention')}
            <input
              type="text"
              inputMode="numeric"
              value={draft.retention}
              onChange={(event) => setDraft({ ...draft, retention: event.target.value })}
              className={inputClass}
            />
          </label>
          <div>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {t('options.ai.usage.save')}
            </Button>
          </div>
          <div className="flex flex-col gap-1 text-xs text-text">
            <span className="text-text-muted">{t('options.ai.usage.byProvider')}</span>
            {providers.length ? (
              <ul className="list-disc pl-5" data-usage-providers>
                {providers.map(([provider, totals]) => (
                  <li key={provider}>
                    {t('options.ai.usage.providerLine', {
                      provider: providerLabel(provider),
                      calls: formatCount(totals.day.calls),
                      input: formatCount(totals.day.input),
                      output: formatCount(totals.day.output),
                      cache: formatCount(totals.day.cache),
                    })}
                  </li>
                ))}
              </ul>
            ) : (
              <span>{t('options.ai.usage.none')}</span>
            )}
          </div>
          {confirmClear ? (
            <div className="flex flex-col gap-1 rounded-md border border-border p-2">
              <p className="text-sm text-danger">{t('options.ai.usage.clearConfirmText')}</p>
              <div className="flex gap-2">
                <Button disabled={busy} onClick={() => void clear()}>
                  {t('options.ai.usage.clearConfirm')}
                </Button>
                <Button onClick={() => setConfirmClear(false)}>{t('options.ai.cancel')}</Button>
              </div>
            </div>
          ) : (
            <div>
              <Button variant="ghost" onClick={() => setConfirmClear(true)}>
                {t('options.ai.usage.clear')}
              </Button>
            </div>
          )}
        </>
      ) : null}
      <p className="text-xs text-text-muted">{t('options.ai.usage.counting')}</p>
      <p className="text-xs text-text-muted" data-notice="usage-local">
        {t('options.ai.usage.local')}
      </p>
      {message ? (
        <p role="status" className={`text-sm ${message.tone === 'error' ? 'text-danger' : 'text-text'}`}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
