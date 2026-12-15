// 옵션의 "AI" 탭(PLAN.md 11.9, 5.10): 내장 모델, 외부 모델 연결, 키 보관소, 자동 보강, 전송 안내.
// - 키 입력은 비밀번호 칸이고 React 상태에만 둔다. 저장한 뒤 비운다. 저장한 키는 끝 네 자리와 출처만 보인다(11.7).
// - "저장하고 연결"은 호스트 권한을 클릭 처리의 맨 처음에 받는다(크롬은 첫 await에서 사용자 동작을 잃는다).
// - 보관소 초기화는 페이지 안의 두 단계 확인으로만(되돌릴 수 없다).
import { useCallback, useEffect, useId, useState } from 'react';
import { AUTO_RUN_CAPS, DEFAULT_LLM_CONFIG, isModelId } from '../../core/llm/llm-config';
import { LLM_PAGE_TEXT_MAX_CHARS } from '../../core/messaging/messages';
import {
  COMPATIBLE_PLACEHOLDER,
  isStrongPassword,
  originFor,
  PASSWORD_MIN,
  VAULT_PROVIDERS,
  type VaultProvider,
} from '../../core/vault/vault';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { BuiltinModelSection } from '../llm/BuiltinModelSection';
import { llmReasonMessage } from '../llm/reason';
import type { LlmRunReason } from '../../core/llm/run-task';
import { browserAiApi, type AiApi, type AiState } from './ai-api';
import { UsageLimitsSection } from './UsageLimitsSection';

const PROVIDER_KEYS = {
  openai: 'options.ai.providerOpenai',
  anthropic: 'options.ai.providerAnthropic',
  google: 'options.ai.providerGoogle',
  openai_compatible: 'options.ai.providerCompatible',
} as const satisfies Record<VaultProvider, string>;

const VAULT_REASON_KEYS = {
  'wrong-password': 'options.ai.reasonWrongPassword',
  'weak-password': 'options.ai.reasonWeakPassword',
  'bad-key': 'options.ai.reasonBadKey',
  'bad-origin': 'options.ai.reasonBadOrigin',
  'bad-model': 'options.ai.reasonBadModel',
  locked: 'options.ai.reasonLocked',
  'storage-exposed': 'options.ai.reasonStorageExposed',
  corrupt: 'options.ai.reasonCorrupt',
  'no-permission': 'options.ai.reasonNoPermission',
  'password-mismatch': 'options.ai.reasonPasswordMismatch',
  'no-key': 'options.ai.reasonNoKey',
} as const;
const LLM_REASONS = new Set<string>([
  'empty-response',
  'connection-failed',
  'auth-failed',
  'rate-limited',
  'timeout',
  'too-long',
  'not-configured',
  'invalid-output',
  'error',
  'locked',
  'no-permission',
  // 6.6b: 연결 시험도 사용 한도에 센다
  'quota',
]);

/** 이유 코드 → 화면 문구 */
export function aiReasonMessage(reason: string): string {
  const key = (VAULT_REASON_KEYS as Record<string, (typeof VAULT_REASON_KEYS)[keyof typeof VAULT_REASON_KEYS]>)[reason];
  if (key) return t(key);
  return llmReasonMessage((LLM_REASONS.has(reason) ? reason : 'error') as LlmRunReason);
}

/** 사용 기록의 제공자 이름(모르는 값은 그대로) */
const providerLabel = (provider: string): string =>
  Object.hasOwn(PROVIDER_KEYS, provider) ? t(PROVIDER_KEYS[provider as VaultProvider]) : provider;

const AUTO_LOCK_CHOICES = [0, 5, 15, 30, 60, 240];
const inputClass =
  'rounded-md border border-border bg-surface-raised px-2 py-1 text-sm text-text focus-visible:outline-2 focus-visible:outline-focus';

export function AiPanel({ api = browserAiApi }: { api?: AiApi }) {
  const ids = {
    provider: useId(),
    model: useId(),
    base: useId(),
    key: useId(),
    pw: useId(),
    pw2: useId(),
    unlock: useId(),
  };
  const [unsupported, setUnsupported] = useState(false);
  const [state, setState] = useState<AiState | null>(null);
  const [provider, setProvider] = useState<VaultProvider | ''>('');
  const [model, setModel] = useState('');
  const [disableReasoning, setDisableReasoning] = useState(DEFAULT_LLM_CONFIG.compatibleDisableReasoning);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changing, setChanging] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [usageRevision, setUsageRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const reload = useCallback(async () => {
    const next = await api.state();
    setState(next);
    return next;
  }, [api]);

  useEffect(() => {
    let active = true;
    void api.state().then((loaded) => {
      if (!active) return;
      setState(loaded);
      if (!loaded) return;
      const current = loaded.config.activeExternal;
      if (current) {
        setProvider(current);
        setModel(loaded.config.models[current] ?? '');
      }
      setDisableReasoning(loaded.config.compatibleDisableReasoning);
      setBaseUrl(loaded.config.compatibleBaseUrl ?? '');
    });
    return () => {
      active = false;
    };
  }, [api]);

  useEffect(() => {
    const refresh = () => {
      void reload();
      setUsageRevision((n) => n + 1);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [reload]);

  const permission = state?.permission;
  const fail = (reason: string) => setMessage({ tone: 'error', text: aiReasonMessage(reason) });
  const vault = state?.vault;
  const stored = provider && vault ? vault.items[provider] : undefined;

  const connect = () => {
    if (!provider) return;
    // 맨 먼저 동기로 검사한다(권한 요청 전에 await가 있으면 안 된다)
    const origin = originFor(provider, baseUrl);
    if (!origin) return fail('bad-origin');
    if (!isModelId(model.trim())) return fail('bad-model');
    const typedKey = apiKey.trim();
    const sameOriginKey = stored && stored.origin === origin;
    if (!typedKey && !sameOriginKey && provider !== 'openai_compatible') return fail('no-key');
    if (vault && !vault.exists) {
      if (!isStrongPassword(password)) return fail('weak-password');
      if (password !== password2) return fail('password-mismatch');
    } else if (vault && !vault.unlocked) return fail('locked');
    const granted = permission?.origin === origin && permission.granted ? true : api.requestPermission(origin);
    setBusy(true);
    void (async () => {
      try {
        if (!(await granted)) return fail('no-permission');
        if (vault && !vault.exists) {
          const made = await api.setup(password);
          if (!made.ok) return fail(made.reason);
        }
        if (typedKey || !sameOriginKey) {
          // 키가 필요 없는 이 기기의 호환 서버(Ollama 등)는 자리 표시 키를 둔다(5.10 결정)
          const saved = await api.setKey(
            provider,
            typedKey || COMPATIBLE_PLACEHOLDER,
            provider === 'openai_compatible' ? baseUrl : undefined,
          );
          if (!saved.ok) return fail(saved.reason);
        }
        const config = await api.saveConfig({
          activeExternal: provider,
          model: { provider, id: model.trim() },
          ...(provider === 'openai_compatible'
            ? { compatibleBaseUrl: baseUrl.trim(), compatibleDisableReasoning: disableReasoning }
            : {}),
        });
        if (!config.ok) return fail(config.reason);
        setApiKey('');
        setPassword('');
        setPassword2('');
        setMessage({ tone: 'ok', text: t('options.ai.connected') });
        await reload();
      } finally {
        setBusy(false);
      }
    })();
  };

  const run = async (action: () => Promise<{ ok: boolean; reason?: string }>, okText: string) => {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (!result.ok) fail(result.reason ?? 'error');
    else setMessage({ tone: 'ok', text: okText });
    await reload();
    return result.ok;
  };

  const testConnection = async () => {
    setBusy(true);
    const result = await api.testConnection();
    if (!result.ok && result.reason === 'no-permission') await reload();
    setUsageRevision((n) => n + 1);
    setBusy(false);
    setMessage(
      result.ok
        ? { tone: 'ok', text: t('options.ai.testOk') }
        : { tone: 'error', text: aiReasonMessage(result.reason) },
    );
  };

  const externalSettings = (
    <div className="mt-4 flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby={`${ids.provider}-title`}>
        <h2 id={`${ids.provider}-title`} className="text-sm font-semibold text-text">
          {t('options.ai.externalTitle')}
        </h2>
        <label className="flex items-start gap-2 text-sm text-text">
          <input
            type="checkbox"
            disabled={busy || !state}
            checked={Boolean(state?.config.preferExternal)}
            onChange={(event) => {
              const preferExternal = event.target.checked;
              void run(() => api.saveConfig({ preferExternal }), t('options.ai.saved'));
            }}
          />
          <span>
            {t('options.ai.preferExternal')}
            <span className="block text-xs text-text-muted">
              {state?.config.preferExternal ? t('options.ai.priorityExternal') : t('options.ai.priority')}
            </span>
          </span>
        </label>
        <p className="text-xs text-text-muted">{t('options.ai.dedicatedKey')}</p>
        <label htmlFor={ids.provider} className="flex flex-col gap-1 text-sm text-text">
          {t('options.ai.provider')}
          <select
            id={ids.provider}
            value={provider}
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value as VaultProvider | '';
              setProvider(next);
              setModel(next ? (state?.config.models[next] ?? '') : '');
              setApiKey('');
              setMessage(null);
            }}
            className={inputClass}
          >
            <option value="">{t('options.ai.providerNone')}</option>
            {VAULT_PROVIDERS.map((id) => (
              <option key={id} value={id}>
                {t(PROVIDER_KEYS[id])}
              </option>
            ))}
          </select>
        </label>
        {provider ? (
          <>
            <label htmlFor={ids.model} className="flex flex-col gap-1 text-sm text-text">
              {t('options.ai.model')}
              <input
                id={ids.model}
                value={model}
                onChange={(event) => setModel(event.target.value)}
                className={inputClass}
              />
            </label>
            {provider === 'openai_compatible' ? (
              <>
                <label htmlFor={ids.base} className="flex flex-col gap-1 text-sm text-text">
                  {t('options.ai.baseUrl')}
                  <input
                    id={ids.base}
                    value={baseUrl}
                    placeholder="https://… /v1"
                    onChange={(event) => setBaseUrl(event.target.value)}
                    className={inputClass}
                  />
                  <span className="text-xs text-text-muted">{t('options.ai.baseUrlHint')}</span>
                </label>
                <label className="flex items-start gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={disableReasoning}
                    disabled={busy}
                    onChange={(event) => setDisableReasoning(event.target.checked)}
                  />
                  <span>
                    {t('options.ai.disableReasoning')}
                    <span className="block text-xs text-text-muted">{t('options.ai.disableReasoningHint')}</span>
                  </span>
                </label>
              </>
            ) : null}
            <label htmlFor={ids.key} className="flex flex-col gap-1 text-sm text-text">
              {t('options.ai.apiKey')}
              <input
                id={ids.key}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                className={inputClass}
              />
              <span className="text-xs text-text-muted">
                {stored?.last4
                  ? t('options.ai.storedKey', { last4: stored.last4, origin: stored.origin })
                  : provider === 'openai_compatible'
                    ? t('options.ai.keyOptional')
                    : t('options.ai.keyHint')}
              </span>
            </label>
            {vault && !vault.exists ? (
              <fieldset className="flex flex-col gap-2 rounded-md border border-border p-2">
                <legend className="px-1 text-xs text-text-muted">{t('options.ai.setupLegend')}</legend>
                <label htmlFor={ids.pw} className="flex flex-col gap-1 text-sm text-text">
                  {t('options.ai.password')}
                  <input
                    id={ids.pw}
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className={inputClass}
                  />
                </label>
                <label htmlFor={ids.pw2} className="flex flex-col gap-1 text-sm text-text">
                  {t('options.ai.passwordConfirm')}
                  <input
                    id={ids.pw2}
                    type="password"
                    autoComplete="new-password"
                    value={password2}
                    onChange={(event) => setPassword2(event.target.value)}
                    className={inputClass}
                  />
                </label>
                <span className="text-xs text-text-muted">{t('options.ai.passwordHint', { min: PASSWORD_MIN })}</span>
              </fieldset>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy} onClick={connect}>
                {t('options.ai.connect')}
              </Button>
              <Button disabled={busy || !state?.config.activeExternal} onClick={() => void testConnection()}>
                {t('options.ai.test')}
              </Button>
              {stored ? (
                <Button
                  disabled={busy}
                  onClick={() => provider && void run(() => api.removeKey(provider), t('options.ai.keyRemoved'))}
                >
                  {t('options.ai.removeKey')}
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-text-muted">{t('options.ai.testHint')}</p>
          </>
        ) : null}
        {message ? (
          <p role="status" className={`text-sm ${message.tone === 'error' ? 'text-danger' : 'text-text'}`}>
            {message.text}
          </p>
        ) : null}
      </section>

      {vault?.exists ? (
        <section className="flex flex-col gap-2" aria-labelledby={`${ids.unlock}-title`}>
          <h2 id={`${ids.unlock}-title`} className="text-sm font-semibold text-text">
            {t('options.ai.vaultTitle')}
          </h2>
          <p className="text-sm text-text">{vault.unlocked ? t('options.ai.unlocked') : t('options.ai.locked')}</p>
          {permission && !permission.granted ? (
            <div className="flex flex-col items-start gap-2 rounded-md border border-border p-3">
              <p className="text-sm text-text">{t('options.ai.permissionMissing', { origin: permission.origin })}</p>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(
                    async () =>
                      (await api.requestPermission(permission.origin))
                        ? { ok: true }
                        : { ok: false, reason: 'no-permission' },
                    t('options.ai.permissionRestored'),
                  )
                }
              >
                {t('options.ai.restorePermission')}
              </Button>
            </div>
          ) : null}
          {vault.unlocked ? (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => void run(() => api.lock(), t('options.ai.lockedNow'))}>
                {t('options.ai.lock')}
              </Button>
              <Button disabled={busy} onClick={() => setChanging(!changing)}>
                {t('options.ai.changePassword')}
              </Button>
            </div>
          ) : (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (busy || !unlockPassword) return;
                void run(() => api.unlock(unlockPassword), t('options.ai.unlockedNow')).then(
                  (ok) => ok && setUnlockPassword(''),
                );
              }}
            >
              <label htmlFor={ids.unlock} className="flex flex-col gap-1 text-sm text-text">
                {t('options.ai.password')}
                <input
                  id={ids.unlock}
                  type="password"
                  autoComplete="current-password"
                  required
                  disabled={busy}
                  value={unlockPassword}
                  onChange={(event) => setUnlockPassword(event.target.value)}
                  className={inputClass}
                />
              </label>
              <Button type="submit" variant="primary" disabled={busy || !unlockPassword}>
                {t('options.ai.unlock')}
              </Button>
            </form>
          )}
          {changing && vault.unlocked ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm text-text">
                {t('options.ai.oldPassword')}
                <input
                  type="password"
                  autoComplete="current-password"
                  value={oldPassword}
                  onChange={(event) => setOldPassword(event.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-text">
                {t('options.ai.newPassword')}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className={inputClass}
                />
              </label>
              <span className="text-xs text-text-muted">{t('options.ai.passwordHint', { min: PASSWORD_MIN })}</span>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(() => api.changePassword(oldPassword, newPassword), t('options.ai.passwordChanged')).then(
                    (ok) => {
                      if (!ok) return;
                      setOldPassword('');
                      setNewPassword('');
                      setChanging(false);
                    },
                  )
                }
              >
                {t('options.ai.save')}
              </Button>
            </div>
          ) : null}
          <label className="flex items-center gap-2 text-sm text-text">
            {t('options.ai.autoLock')}
            <select
              value={state?.config.autoLockMinutes ?? DEFAULT_LLM_CONFIG.autoLockMinutes}
              onChange={(event) => void run(() => api.setAutoLock(Number(event.target.value)), t('options.ai.saved'))}
              className={inputClass}
            >
              {AUTO_LOCK_CHOICES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes ? t('options.ai.minutes', { minutes }) : t('options.ai.autoLockOff')}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1 rounded-md border border-border p-3 text-sm text-text">
            <p className="font-semibold">{t('options.ai.lockRecommendation')}</p>
            <p className="text-xs leading-relaxed text-text-muted">{t('options.ai.vaultSafety')}</p>
          </div>
          {confirmReset ? (
            <div className="flex flex-col gap-1 rounded-md border border-border p-2">
              <p className="text-sm text-danger">{t('options.ai.resetConfirmText')}</p>
              <div className="flex gap-2">
                <Button
                  disabled={busy}
                  onClick={() =>
                    void run(() => api.reset(), t('options.ai.resetDone')).then(() => setConfirmReset(false))
                  }
                >
                  {t('options.ai.resetConfirm')}
                </Button>
                <Button onClick={() => setConfirmReset(false)}>{t('options.ai.cancel')}</Button>
              </div>
            </div>
          ) : (
            <div>
              <Button variant="ghost" onClick={() => setConfirmReset(true)}>
                {t('options.ai.reset')}
              </Button>
            </div>
          )}
        </section>
      ) : null}

      <UsageLimitsSection revision={usageRevision} api={api} providerLabel={providerLabel} />

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-text">{t('options.ai.autoTitle')}</h2>
        <label className="flex items-start gap-2 text-sm text-text">
          <input
            type="checkbox"
            checked={Boolean(state?.config.autoEnrichExternal)}
            onChange={(event) =>
              void run(() => api.saveConfig({ autoEnrichExternal: event.target.checked }), t('options.ai.saved'))
            }
          />
          <span>
            {t('options.ai.autoEnrich')}
            <span className="block text-xs text-text-muted">
              {t('options.ai.autoEnrichHint', { external: AUTO_RUN_CAPS.external, builtin: AUTO_RUN_CAPS.builtin })}
            </span>
          </span>
        </label>
      </section>

      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold text-text">{t('options.ai.sendTitle')}</h2>
        <ul className="list-disc pl-5 text-xs text-text-muted">
          <li>{t('options.ai.sendExtract', { chars: LLM_PAGE_TEXT_MAX_CHARS })}</li>
          <li>{t('options.ai.sendLearn')}</li>
          <li>{t('options.ai.sendPreset')}</li>
          <li>{t('options.ai.sendLibrary')}</li>
          <li>{t('options.ai.sendTest')}</li>
          <li>{t('options.ai.sendAuto')}</li>
        </ul>
      </section>
    </div>
  );

  return (
    <div className="flex flex-col gap-6">
      <BuiltinModelSection onUnsupported={setUnsupported} />
      <details
        open={
          unsupported ||
          Boolean(message || vault?.exists || state?.config.activeExternal || state?.config.preferExternal)
        }
        className="rounded-lg border border-border p-3"
      >
        <summary className="cursor-pointer text-sm font-semibold text-text">{t('options.ai.externalSettings')}</summary>
        {externalSettings}
      </details>
    </div>
  );
}
