import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { ACCESS_PORT, type AccessTask } from '../../core/background/auto-access';
import { BuiltinModelSection } from '../llm/BuiltinModelSection';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { AccessDialog } from '../llm/AccessDialog';
import { browserAiApi, type AiState } from '../options/ai-api';

interface Prompt {
  task: AccessTask;
  state: AiState;
  reply(accepted: boolean): void;
}

const notices = { page: 'popup.paper.autoPage', pdf: 'popup.paper.autoPdf', scan: 'popup.paper.autoScan' } as const;

export function AutomaticAccess() {
  const [offer, setOffer] = useState<{ scan: boolean; shown(): void } | null>(null);
  useEffect(() => {
    offer?.shown();
  }, [offer]);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let closed = false;
    let port: ReturnType<typeof browser.runtime.connect> | undefined;
    // StrictMode의 첫 정리 이후에 한 번만 연결한다.
    queueMicrotask(() => {
      if (closed) return;
      const channel = browser.runtime.connect({ name: ACCESS_PORT });
      port = channel;
      const respond = (response: 'shown' | 'continue' | 'cancel') => {
        if (!closed) channel.postMessage(response);
      };
      channel.onDisconnect.addListener(() => {
        closed = true;
        setPrompt(null);
      });
      channel.onMessage.addListener((task: unknown) => {
        if (task === 'download' || task === 'download-scan') {
          setOffer({
            scan: task === 'download-scan',
            shown: () => respond('shown'),
          });
          return;
        }
        if (task !== 'page' && task !== 'pdf' && task !== 'scan') return;
        const reply = (accepted: boolean) => {
          respond(accepted ? 'continue' : 'cancel');
          setPrompt(null);
        };
        void browserAiApi.state().then((state) => {
          if (closed) return;
          if (!state?.config.autoEnrichExternal || !state.permission) return reply(false);
          setPrompt({ task, state, reply });
        });
      });
    });
    return () => {
      closed = true;
      port?.disconnect();
    };
  }, []);
  if (offer) {
    const dismiss = () => setOffer(null);
    return (
      <AccessDialog title={t('popup.modelOffer.title')} busy={false} onCancel={dismiss}>
        <BuiltinModelSection offer={{ scan: offer.scan, dismiss }} />
      </AccessDialog>
    );
  }
  if (!prompt) return null;
  const { state, task, reply } = prompt;
  const origin = state.permission?.granted ? undefined : state.permission?.origin;
  const unlock = !origin && !state.vault.unlocked;
  const proceed = async (form: HTMLFormElement) => {
    setBusy(true);
    setError('');
    if (origin) {
      if (!(await browserAiApi.requestPermission(origin))) {
        setError(t('options.ai.reasonNoPermission'));
        setBusy(false);
        return;
      }
    } else if (unlock) {
      const field = form.elements.namedItem('password') as HTMLInputElement;
      const result = browserAiApi.unlock(field.value);
      field.value = '';
      if (!(await result).ok) {
        setError(t('options.library.rename.unlockFailed'));
        setBusy(false);
        return;
      }
    }
    const next = await browserAiApi.state();
    setBusy(false);
    if (!next?.permission || !next.config.autoEnrichExternal || next.permission.origin !== state.permission?.origin)
      return reply(false);
    if (next.vault.unlocked && next.permission.granted) reply(true);
    else setPrompt({ ...prompt, state: next });
  };
  return (
    <AccessDialog origin={origin} busy={busy} onCancel={() => reply(false)}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void proceed(e.currentTarget);
        }}
      >
        <p className="text-sm text-text">{t(notices[task], { origin: state.permission!.origin })}</p>
        {unlock ? (
          <label className="flex flex-col gap-1 text-sm text-text">
            {t('options.ai.password')}
            <input
              type="password"
              required
              name="password"
              autoComplete="off"
              disabled={busy}
              className="rounded-md border border-border bg-surface px-3 py-2 text-sm text-text"
            />
          </label>
        ) : null}
        {error ? (
          <p className="text-xs text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={busy}>
          {origin ? t('options.ai.grantContinue') : t('popup.paper.unlockEstimate')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => reply(false)}>
          {t('options.ai.cancel')}
        </Button>
      </form>
    </AccessDialog>
  );
}
