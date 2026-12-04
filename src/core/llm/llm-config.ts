// 외부 LLM 연결 설정(PLAN.md 11.7, 5.9). 비밀이 아닌 값만 둔다(키는 키 보관소에). local:llmConfig.
// 화면(5.10)이 저장하고, 백그라운드의 외부 제공자·자동 실행이 읽는다. zod 없이 손으로 본다(작다).
import { VAULT_PROVIDERS, type VaultProvider } from '../vault/vault';

export const LLM_CONFIG_STORAGE_KEY = 'llmConfig';
export { LLM_FIXED_ORIGINS, LLM_PERMISSION_INTENT_KEY, llmPermissionPatterns } from '../sites/llm-permission';
/** 모델 ID: 제공자의 모델 이름(예: gpt-…, claude-…, gemini-…). 주소에 들어가므로 글자를 좁힌다 */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

export interface LlmConfig {
  activeExternal: VaultProvider | null;
  models: Partial<Record<VaultProvider, string>>;
  compatibleBaseUrl?: string;
  /** 자동 실행에 외부 모델을 쓸지(기본 꺼짐, 과금) */
  autoEnrichExternal: boolean;
  /** 키 보관소 자동 잠금(분, 5.8) */
  autoLockMinutes: number;
}

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  activeExternal: null,
  models: {},
  autoEnrichExternal: false,
  autoLockMinutes: 0,
};

const isProvider = (value: unknown): value is VaultProvider =>
  typeof value === 'string' && (VAULT_PROVIDERS as readonly string[]).includes(value);

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && MODEL_ID.test(value) && !value.includes('..');
}

/** 저장소 값을 읽는다. 맞지 않는 칸은 기본값 */
export function parseLlmConfig(value: unknown): LlmConfig {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const models: LlmConfig['models'] = {};
  if (raw.models && typeof raw.models === 'object')
    for (const [provider, model] of Object.entries(raw.models as Record<string, unknown>))
      if (isProvider(provider) && isModelId(model)) models[provider] = model;
  const minutes = Number(raw.autoLockMinutes ?? 0);
  return {
    activeExternal: isProvider(raw.activeExternal) ? raw.activeExternal : null,
    models,
    ...(typeof raw.compatibleBaseUrl === 'string' && raw.compatibleBaseUrl.length <= 2000
      ? { compatibleBaseUrl: raw.compatibleBaseUrl }
      : {}),
    autoEnrichExternal: raw.autoEnrichExternal === true,
    autoLockMinutes: Number.isInteger(minutes) && minutes > 0 && minutes <= 1440 ? minutes : 0,
  };
}
