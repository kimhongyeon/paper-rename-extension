// 옵션의 다운로드 후 자동 보정(PLAN.md 12.5, 6.9)이 쓰는 브라우저 기능. 화면은 이 인터페이스만 알고 시험은 가짜를 넘긴다.
import { browser } from 'wxt/browser';
import { loadRuntimeConfig } from '../../core/config/runtime-settings';
import {
  AUTO_FIX_LOG_KEY,
  AUTO_FIX_STORAGE_KEY,
  parseAutoFixLog,
  parseAutoFixSettings,
  type AutoFixLogEntry,
} from '../../core/library/auto-fix';
import { LLM_CONFIG_STORAGE_KEY, parseLlmConfig } from '../../core/llm/llm-config';
import type { VaultProvider } from '../../core/vault/vault';

export interface AutoFixState {
  enabled: boolean;
  /** 일반 탭의 저장 폴더(다운로드 안 하위 경로) */
  downloadFolder: string;
  useCrossref: boolean;
  /** 자동 실행에 외부 모델을 쓰면 그 제공자(전송 알림) */
  external: VaultProvider | null;
  log: AutoFixLogEntry[];
}

export interface AutoFixApi {
  load(): Promise<AutoFixState>;
  save(enabled: boolean): Promise<void>;
  /** 설정·결과가 바뀌면 부른다. 멈추는 함수를 돌려준다 */
  watch(onChange: () => void): () => void;
}

const WATCHED = new Set([AUTO_FIX_STORAGE_KEY, AUTO_FIX_LOG_KEY, LLM_CONFIG_STORAGE_KEY]);

export function createBrowserAutoFixApi(): AutoFixApi {
  return {
    async load() {
      const [local, config] = await Promise.all([
        browser.storage.local.get([AUTO_FIX_STORAGE_KEY, AUTO_FIX_LOG_KEY, LLM_CONFIG_STORAGE_KEY]),
        new Promise<Parameters<Parameters<typeof loadRuntimeConfig>[1]>[0]>((resolve) =>
          loadRuntimeConfig(
            (keys, callback) =>
              void browser.storage.sync.get(keys).then(
                (items) => callback(items),
                () => callback(undefined),
              ),
            resolve,
          ),
        ),
      ]);
      const llm = parseLlmConfig(local[LLM_CONFIG_STORAGE_KEY]);
      return {
        enabled: parseAutoFixSettings(local[AUTO_FIX_STORAGE_KEY]).enabled,
        downloadFolder: config.settings.downloadFolder,
        useCrossref: config.settings.useCrossref,
        external: llm.autoEnrichExternal ? llm.activeExternal : null,
        log: parseAutoFixLog(local[AUTO_FIX_LOG_KEY]),
      };
    },
    save: (enabled) => browser.storage.local.set({ [AUTO_FIX_STORAGE_KEY]: { enabled } }),
    watch(onChange) {
      const listener = (changes: Record<string, unknown>, area: string) => {
        if (area === 'sync' || Object.keys(changes).some((key) => WATCHED.has(key))) onChange();
      };
      browser.storage.onChanged.addListener(listener);
      return () => browser.storage.onChanged.removeListener(listener);
    },
  };
}
