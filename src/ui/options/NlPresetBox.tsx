// 옵션 양식 화면의 "문장으로 만들기"(PLAN.md 11.6의 3, 5.6). 문장을 모델에 보내 토큰을 받고, 저장하지 않은 초안으로 연다.
// 저장은 편집기의 "저장" 단추로만 한다(견본 미리보기를 본 뒤). D16: 문장 읽기가 먼저라 모델이 없어도 단추를 켠다.
import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { LlmRunReason } from '../../core/llm/run-task';
import { NL_PRESET_TEXT_MAX, groundedPreset, type NlPreset, type NlPresetOutput } from '../../core/llm/tasks/nl-preset';
import { LLM_MESSAGES } from '../../core/messaging/messages';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { ModelDownloadLink } from '../llm/ModelDownloadLink';
import { llmReasonMessage } from '../llm/reason';

export interface NlPresetApi {
  status(): Promise<{ available: boolean; reason?: LlmRunReason }>;
  run(
    text: string,
    side: 'paper' | 'report',
  ): Promise<{ ok: true; value: NlPresetOutput } | { ok: false; reason: LlmRunReason }>;
}

export const browserNlPresetApi: NlPresetApi = {
  async status() {
    try {
      const status = (await browser.runtime.sendMessage({ type: LLM_MESSAGES.STATUS })) as {
        available?: boolean;
        reason?: LlmRunReason;
      } | null;
      return status
        ? { available: Boolean(status.available), ...(status.reason ? { reason: status.reason } : {}) }
        : { available: false, reason: 'error' };
    } catch {
      return { available: false, reason: 'error' };
    }
  },
  async run(text, side) {
    try {
      const result = (await browser.runtime.sendMessage({
        type: LLM_MESSAGES.RUN,
        task: 'nl-preset',
        input: { text, side },
      })) as { ok?: boolean; value?: NlPresetOutput; reason?: LlmRunReason } | null;
      return result?.ok && result.value
        ? { ok: true, value: result.value }
        : { ok: false, reason: result?.reason ?? 'error' };
    } catch {
      return { ok: false, reason: 'error' };
    }
  },
};

export function NlPresetBox({
  api = browserNlPresetApi,
  onDraft,
}: {
  api?: NlPresetApi;
  onDraft: (preset: NlPreset, side: 'paper' | 'report', sentence: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [side, setSide] = useState<'paper' | 'report'>('paper');
  const [status, setStatus] = useState<{ available: boolean; reason?: LlmRunReason } | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    const sequence = generation;
    void api
      .status()
      .catch(() => ({ available: false, reason: 'error' as const }))
      .then((next) => active && setStatus(next));
    return () => {
      active = false;
      sequence.current++;
    };
  }, [api]);

  const make = async () => {
    const sentence = text.trim();
    if (!sentence) return;
    setMessage('');
    // D16(사용자 결정): 문장 읽기를 먼저 한다. 문장에서 필드를 찾으면 모델을 부르지 않는다(모델이 없어도 쓴다).
    // 못 찾을 때만, 모델을 쓸 수 있으면 모델에 묻고 그 답도 문장에 대조한다(core/llm/tasks/nl-preset).
    let preset = groundedPreset(sentence, side, null);
    if (!preset) {
      if (!status?.available) {
        setMessage(`${t('options.nlPreset.notFound')} ${llmReasonMessage(status?.reason ?? 'not-configured')}`);
        return;
      }
      setRunning(true);
      const current = generation.current;
      const result = await api.run(sentence, side).catch(() => ({ ok: false as const, reason: 'error' as const }));
      setRunning(false);
      if (current !== generation.current) return;
      preset = groundedPreset(sentence, side, result.ok ? result.value : null);
      if (!preset) {
        setMessage(result.ok ? t('options.nlPreset.notFound') : llmReasonMessage(result.reason));
        return;
      }
    }
    setMessage(t('options.nlPreset.opened'));
    onDraft(preset, side, sentence);
  };

  const unavailable = status !== null && !status.available;
  return (
    <section className="surface-panel sentence-editor flex flex-col gap-3" aria-label={t('options.nlPreset.title')}>
      <h2 className="flex items-center gap-2 text-base font-semibold text-text">{t('options.nlPreset.title')}</h2>
      <label htmlFor={id} className="sr-only">
        {t('options.nlPreset.label')}
      </label>
      <textarea
        id={id}
        value={text}
        maxLength={NL_PRESET_TEXT_MAX}
        rows={2}
        placeholder={t('options.nlPreset.placeholder')}
        onChange={(event) => {
          generation.current++;
          setText(event.target.value);
        }}
        className="rounded-md border border-border bg-surface-raised p-2 text-xs text-text"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          aria-label={t('options.nlPreset.side')}
          value={side}
          onChange={(event) => {
            generation.current++;
            setSide(event.target.value === 'report' ? 'report' : 'paper');
          }}
          className="rounded-md border border-border bg-surface-raised px-1 py-0.5 text-xs text-text"
        >
          <option value="paper">{t('options.nlPreset.sidePaper')}</option>
          <option value="report">{t('options.nlPreset.sideReport')}</option>
        </select>
        <Button size="sm" onClick={() => void make()} disabled={running || !text.trim()}>
          {running ? t('options.nlPreset.making') : t('options.nlPreset.make')}
        </Button>
      </div>
      <p className="text-xs text-text-muted" role="status">
        {message || (unavailable ? t('options.nlPreset.hintNoModel') : t('options.nlPreset.hint'))}
      </p>
      {unavailable && <ModelDownloadLink reason={status?.reason} />}
    </section>
  );
}
