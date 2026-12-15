// 서비스 워커의 키 보관소 쪽(PLAN.md 11.7, 5.8). llm-vault-* 메시지를 받는다(관문이 확장 화면에서 온 것만 넘긴다).
// - 응답은 이유 코드와 상태(last4·출처)뿐이다. 키를 돌려주는 메시지는 없다(getKey는 5.9의 제공자 구현만 부른다).
// - 시작할 때마다 storage.local을 확장 화면 전용(TRUSTED_CONTEXTS)으로 막는다. 끝나기 전·실패하면 키를 쓰지 않는다
//   (보관소 쓰기가 이 약속을 기다린다, advisor).
// - 자동 잠금(선택, 분): chrome.alarms로 시간이 되면 세션의 복호화 키를 지운다(다음에 키를 읽을 때까지 남겨 두지 않는다).
//   설정은 local:llmConfig.autoLockMinutes(0이면 끔, 저장된 값이 없으면 기본 60분).
import { LLM_MESSAGES } from '../messaging/messages';
import { createVault, originFor, VAULT_PROVIDERS, type Area, type VaultProvider } from '../vault/vault';
import { AUTO_LOCK_MAX_MINUTES, isModelId, parseLlmConfig } from '../llm/llm-config';

export { LLM_CONFIG_STORAGE_KEY } from '../llm/llm-config';
import { LLM_CONFIG_STORAGE_KEY } from '../llm/llm-config';
export const AUTO_LOCK_ALARM = 'vault-auto-lock';

type SendResponse = (response?: unknown) => void;
type Items = Record<string, unknown>;

/** 콜백식(chrome)·Promise식(browser) 저장소 영역 */
interface RawArea {
  get(key: string, callback?: (items: Items) => void): unknown;
  set(items: Items, callback?: () => void): unknown;
  remove(key: string, callback?: () => void): unknown;
  setAccessLevel?(options: { accessLevel: string }): unknown;
}

export interface VaultBackgroundApi {
  storage: { local: RawArea; session: RawArea };
  alarms?: {
    create(name: string, info: { delayInMinutes: number }): unknown;
    clear(name: string, callback?: (cleared: boolean) => void): unknown;
    onAlarm: { addListener(fn: (alarm: { name: string }) => void): void };
  };
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  Boolean(value) && typeof (value as { then?: unknown }).then === 'function';

/** 콜백과 Promise를 모두 받는 영역을 Promise식으로 */
export function promiseArea(area: RawArea): Area {
  const call = <T>(fn: (done: (value: T) => void) => unknown): Promise<T> =>
    new Promise((resolve, reject) => {
      let settled = false;
      const resolveOnce = (value: T) => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };
      const done = (value: T) => {
        // Chrome 콜백 API는 실패해도 콜백을 호출하고 그 안에서만 lastError를 노출한다.
        const error = (globalThis as { chrome?: { runtime?: { lastError?: unknown } } }).chrome?.runtime?.lastError;
        if (error && !settled) {
          settled = true;
          reject(new Error('storage operation failed'));
          return;
        }
        resolveOnce(value);
      };
      try {
        const result = fn(done);
        if (isThenable(result)) result.then((value) => resolveOnce(value as T), reject);
      } catch (error) {
        reject(error);
      }
    });
  return {
    get: (key) => call<Items>((done) => area.get(key, (items) => done(items ?? {}))).then((items) => items ?? {}),
    set: (items) => call<void>((done) => area.set(items, () => done(undefined))),
    remove: (key) => call<void>((done) => area.remove(key, () => done(undefined))),
  };
}

/** local을 확장 화면 전용으로. 지원하지 않거나 실패하면 false(키를 쓰지 않는다) */
export async function restrictLocalStorage(area: RawArea): Promise<boolean> {
  if (typeof area.setAccessLevel !== 'function') return false;
  try {
    await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    return true;
  } catch {
    return false;
  }
}

const isProvider = (value: unknown): value is VaultProvider =>
  typeof value === 'string' && (VAULT_PROVIDERS as readonly string[]).includes(value);

export function createVaultBackground(api: VaultBackgroundApi, options: { iterations?: number } = {}) {
  const local = promiseArea(api.storage.local);
  const session = promiseArea(api.storage.session);
  // 워커가 시작할 때마다 부른다(이 함수는 시작 때 한 번 불린다)
  const ready = restrictLocalStorage(api.storage.local);

  async function autoLockMinutes(): Promise<number> {
    return parseLlmConfig((await local.get(LLM_CONFIG_STORAGE_KEY))[LLM_CONFIG_STORAGE_KEY]).autoLockMinutes;
  }

  const vault = createVault({
    local,
    session,
    storageReady: () => ready,
    autoLockMinutes,
    ...(options.iterations ? { iterations: options.iterations } : {}),
  });

  async function scheduleAutoLock(): Promise<void> {
    const delayInMinutes = await vault.remainingLockMinutes(await autoLockMinutes());
    if (!api.alarms) {
      if (delayInMinutes !== null) throw new Error('Auto-lock alarm unavailable');
      return;
    }
    if (delayInMinutes !== null) await Promise.resolve(api.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes }));
    else await Promise.resolve(api.alarms.clear(AUTO_LOCK_ALARM)).catch(() => undefined);
  }

  // 알람이 울리면: 정한 시간 동안 쓰지 않았으면 status가 잠근다. 그새 썼으면(5.9 제공자) 남은 시간으로 다시 건다.
  api.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_LOCK_ALARM) void scheduleAutoLock().catch(() => vault.lock().catch(() => undefined));
  });

  async function handle(message: Record<string, unknown>): Promise<unknown> {
    switch (message.type) {
      case LLM_MESSAGES.VAULT_STATUS: {
        const config = parseLlmConfig((await local.get(LLM_CONFIG_STORAGE_KEY))[LLM_CONFIG_STORAGE_KEY]);
        return { ok: true, status: await vault.status(), autoLockMinutes: config.autoLockMinutes, config };
      }
      case LLM_MESSAGES.SAVE_CONFIG: {
        const current = ((await local.get(LLM_CONFIG_STORAGE_KEY))[LLM_CONFIG_STORAGE_KEY] ?? {}) as Items;
        const next: Items = { ...current };
        if (message.activeExternal !== undefined) next.activeExternal = message.activeExternal;
        if (message.model && typeof message.model === 'object') {
          const { provider, id } = message.model as { provider: string; id: string };
          if (!isModelId(id) || !isProvider(provider)) return { ok: false, reason: 'bad-model' };
          next.models = { ...((current.models as Items) ?? {}), [provider]: id };
        }
        if (typeof message.compatibleBaseUrl === 'string') {
          if (!originFor('openai_compatible', message.compatibleBaseUrl)) return { ok: false, reason: 'bad-origin' };
          next.compatibleBaseUrl = message.compatibleBaseUrl;
        }
        if (typeof message.compatibleDisableReasoning === 'boolean')
          next.compatibleDisableReasoning = message.compatibleDisableReasoning;
        if (typeof message.preferExternal === 'boolean') next.preferExternal = message.preferExternal;
        if (typeof message.autoEnrichExternal === 'boolean') next.autoEnrichExternal = message.autoEnrichExternal;
        // 검사한 모양으로만 저장한다(모르는 칸·잘못된 값은 버린다)
        await local.set({ [LLM_CONFIG_STORAGE_KEY]: parseLlmConfig(next) });
        return { ok: true };
      }
      case LLM_MESSAGES.VAULT_SETUP:
        return vault.setup(String(message.password ?? ''));
      case LLM_MESSAGES.VAULT_UNLOCK:
        return vault.unlock(String(message.password ?? ''));
      case LLM_MESSAGES.VAULT_LOCK:
        await vault.lock();
        return { ok: true };
      case LLM_MESSAGES.VAULT_SET_KEY:
        if (!isProvider(message.provider)) return { ok: false, reason: 'bad-key' };
        return vault.setKey(
          message.provider,
          String(message.apiKey ?? ''),
          typeof message.baseUrl === 'string' ? message.baseUrl : undefined,
        );
      case LLM_MESSAGES.VAULT_REMOVE_KEY:
        if (!isProvider(message.provider)) return { ok: false, reason: 'no-key' };
        return vault.removeKey(message.provider);
      case LLM_MESSAGES.VAULT_CHANGE_PASSWORD:
        return vault.changePassword(String(message.oldPassword ?? ''), String(message.newPassword ?? ''));
      case LLM_MESSAGES.VAULT_RESET:
        return vault.reset();
      case LLM_MESSAGES.VAULT_SET_AUTO_LOCK: {
        const minutes = Number(message.minutes);
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > AUTO_LOCK_MAX_MINUTES)
          return { ok: false, reason: 'bad-minutes' };
        const current = ((await local.get(LLM_CONFIG_STORAGE_KEY))[LLM_CONFIG_STORAGE_KEY] ?? {}) as Items;
        await local.set({ [LLM_CONFIG_STORAGE_KEY]: { ...current, autoLockMinutes: minutes } });
        return { ok: true };
      }
      default:
        return undefined;
    }
  }

  return {
    vault,
    ready,
    /** 보관소 메시지면 처리하고 true, 아니면 null */
    onMessage(message: Record<string, unknown>, sendResponse: SendResponse): boolean | null {
      const type = String(message.type ?? '');
      if (!type.startsWith('llm-vault-')) return null;
      handle(message)
        .then(async (response) => {
          try {
            await scheduleAutoLock();
          } catch {
            // 자동 잠금을 보장할 수 없다면 복호화된 키를 세션에 남기지 않는다.
            await vault.lock().catch(() => undefined);
            sendResponse({ ok: false, reason: 'error' });
            return;
          }
          // 이유 코드·상태만 보낸다. 예외 문구는 화면으로 가지 않는다(11.7)
          sendResponse(response ?? { ok: false, reason: 'unknown' });
        })
        .catch(() => sendResponse({ ok: false, reason: 'error' }));
      return true;
    },
  };
}

export type VaultBackground = ReturnType<typeof createVaultBackground>;
