// 옵션 "AI" 탭이 쓰는 브라우저 기능(PLAN.md 11.9, 5.10). 화면은 이 인터페이스만 알고, 시험은 가짜를 넘긴다.
// 키 보관소·연결 설정은 백그라운드 메시지(llm-vault-*)로만 다룬다. 키 원문을 돌려받는 메시지는 없다(11.7).
import { browser } from 'wxt/browser';
import type { LlmConfig } from '../../core/llm/llm-config';
import { LLM_PERMISSION_INTENT_KEY, llmPermissionPatterns } from '../../core/sites/llm-permission';
import { LLM_MESSAGES } from '../../core/messaging/messages';
import type { VaultProvider, VaultStatus } from '../../core/vault/vault';

export type AiResult = { ok: true } | { ok: false; reason: string };

export interface AiState {
  vault: VaultStatus;
  config: LlmConfig;
}

export interface ConfigPatch {
  activeExternal?: VaultProvider | null;
  model?: { provider: VaultProvider; id: string };
  compatibleBaseUrl?: string;
  autoEnrichExternal?: boolean;
}

export interface AiApi {
  state(): Promise<AiState | null>;
  setup(password: string): Promise<AiResult>;
  unlock(password: string): Promise<AiResult>;
  lock(): Promise<AiResult>;
  changePassword(oldPassword: string, newPassword: string): Promise<AiResult>;
  reset(): Promise<AiResult>;
  setKey(provider: VaultProvider, apiKey: string, baseUrl?: string): Promise<AiResult>;
  removeKey(provider: VaultProvider): Promise<AiResult>;
  saveConfig(patch: ConfigPatch): Promise<AiResult>;
  setAutoLock(minutes: number): Promise<AiResult>;
  testConnection(): Promise<AiResult>;
  /**
   * 호스트 권한을 받는다. 클릭 처리 안에서 **기다리는 것 없이 맨 먼저** 불러야 한다(크롬은 첫 await에서 사용자 동작을 잃는다).
   * 권한 추가 처리기가 허용 사이트로 적지 않게 의도를 먼저 적는다(기다리지 않는다).
   */
  requestPermission(origin: string): Promise<boolean>;
}

async function send(message: Record<string, unknown>): Promise<AiResult> {
  try {
    const response = (await browser.runtime.sendMessage(message)) as { ok?: boolean; reason?: string } | null;
    return response?.ok ? { ok: true } : { ok: false, reason: response?.reason ?? 'error' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

export const browserAiApi: AiApi = {
  async state() {
    try {
      const response = (await browser.runtime.sendMessage({ type: LLM_MESSAGES.VAULT_STATUS })) as {
        ok?: boolean;
        status?: VaultStatus;
        config?: LlmConfig;
      } | null;
      return response?.ok && response.status && response.config
        ? { vault: response.status, config: response.config }
        : null;
    } catch {
      return null;
    }
  },
  setup: (password) => send({ type: LLM_MESSAGES.VAULT_SETUP, password }),
  unlock: (password) => send({ type: LLM_MESSAGES.VAULT_UNLOCK, password }),
  lock: () => send({ type: LLM_MESSAGES.VAULT_LOCK }),
  changePassword: (oldPassword, newPassword) =>
    send({ type: LLM_MESSAGES.VAULT_CHANGE_PASSWORD, oldPassword, newPassword }),
  reset: () => send({ type: LLM_MESSAGES.VAULT_RESET }),
  setKey: (provider, apiKey, baseUrl) =>
    send({ type: LLM_MESSAGES.VAULT_SET_KEY, provider, apiKey, ...(baseUrl ? { baseUrl } : {}) }),
  removeKey: (provider) => send({ type: LLM_MESSAGES.VAULT_REMOVE_KEY, provider }),
  saveConfig: (patch) => send({ type: LLM_MESSAGES.SAVE_CONFIG, ...patch }),
  setAutoLock: (minutes) => send({ type: LLM_MESSAGES.VAULT_SET_AUTO_LOCK, minutes }),
  testConnection: () => send({ type: LLM_MESSAGES.TEST_CONNECTION }),
  requestPermission(origin) {
    void browser.storage.session
      .set({ [LLM_PERMISSION_INTENT_KEY]: { origin, at: Date.now() } })
      .catch(() => undefined);
    return browser.permissions.request({ origins: llmPermissionPatterns(origin) }).catch(() => false);
  },
};
