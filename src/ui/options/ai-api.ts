// 옵션 "AI" 탭이 쓰는 브라우저 기능(PLAN.md 11.9, 5.10). 화면은 이 인터페이스만 알고, 시험은 가짜를 넘긴다.
// 키 보관소·연결 설정은 백그라운드 메시지(llm-vault-*)로만 다룬다. 키 원문을 돌려받는 메시지는 없다(11.7).
import { browser } from 'wxt/browser';
import type { LlmConfig } from '../../core/llm/llm-config';
import type { UsageStatus } from '../../core/llm/usage/ledger';
import type { SettingsProblem, UsageSettings } from '../../core/llm/usage/limits';
import { LLM_PERMISSION_INTENT_KEY, llmPermissionPatterns } from '../../core/sites/llm-permission';
import { LLM_MESSAGES } from '../../core/messaging/messages';
import { originFor, type VaultProvider, type VaultStatus } from '../../core/vault/vault';

export type AiResult = { ok: true } | { ok: false; reason: string };

export interface AiState {
  vault: VaultStatus;
  config: LlmConfig;
  permission?: { origin: string; granted: boolean };
}

export interface ConfigPatch {
  activeExternal?: VaultProvider | null;
  model?: { provider: VaultProvider; id: string };
  compatibleBaseUrl?: string;
  compatibleDisableReasoning?: boolean;
  autoEnrichExternal?: boolean;
  preferExternal?: boolean;
}

/** 한도 저장 결과. 칸이 틀리면 problem(어느 칸인지) */
export type UsageSaveResult = { ok: true } | { ok: false; reason: string; problem?: SettingsProblem | null };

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
  /** 6.6b 사용 한도: 지금 사용량·한도·막힘. 읽지 못하면 null */
  usageStatus(): Promise<UsageStatus | null>;
  saveUsage(settings: UsageSettings): Promise<UsageSaveResult>;
  clearUsage(): Promise<AiResult>;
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
      if (!response?.ok || !response.status || !response.config) return null;
      const { status: vault, config } = response;
      const provider = config.activeExternal;
      if (!provider) return { vault, config };
      const origin = originFor(provider, config.compatibleBaseUrl);
      if (!origin || vault.items[provider]?.origin !== origin) return { vault, config };
      const granted = await browser.permissions.contains({ origins: llmPermissionPatterns(origin) });
      return { vault, config, permission: { origin, granted } };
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
  async usageStatus() {
    try {
      const response = (await browser.runtime.sendMessage({ type: LLM_MESSAGES.USAGE_STATUS })) as {
        ok?: boolean;
        status?: UsageStatus;
      } | null;
      return response?.ok && response.status ? response.status : null;
    } catch {
      return null;
    }
  },
  async saveUsage(settings) {
    try {
      const response = (await browser.runtime.sendMessage({ type: LLM_MESSAGES.USAGE_SAVE, settings })) as {
        ok?: boolean;
        reason?: string;
        problem?: SettingsProblem | null;
      } | null;
      if (response?.ok) return { ok: true };
      return {
        ok: false,
        reason: response?.reason ?? 'error',
        ...(response?.problem ? { problem: response.problem } : {}),
      };
    } catch {
      return { ok: false, reason: 'error' };
    }
  },
  clearUsage: () => send({ type: LLM_MESSAGES.USAGE_CLEAR }),
  requestPermission(origin) {
    void browser.storage.session
      .set({ [LLM_PERMISSION_INTENT_KEY]: { origin, at: Date.now() } })
      .catch(() => undefined);
    return browser.permissions.request({ origins: llmPermissionPatterns(origin) }).catch(() => false);
  },
};
