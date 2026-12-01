// 백그라운드가 다운로드 이름을 지을 때 쓰는 설정 (PLAN.md 9.4, 3.10).
// 통합 설정(sync:settings)과 활성 프리셋을 읽는다. 통합 설정이 아직 없으면(마이그레이션이 끝나기 전, 또는 저장이 실패한 경우)
// 옛 키에서 마이그레이션과 같은 규칙(buildMigration)으로 그 자리에서 만든다. 그래서 업데이트 직후 첫 다운로드도
// 사용자가 꺼 둔 쪽을 켜거나 템플릿을 바꾸지 않는다.
// 서비스 워커의 저장소 읽기는 콜백으로 한다. 테스트의 동기 모의 객체에서 결정이 같은 틱에 끝나야 하는 기존 동작을 지킨다.
import { BUILTIN_PAPER_PRESETS, BUILTIN_REPORT_PRESETS, DEFAULT_PRESET_IDS } from '../format/presets';
import type { Template } from '../format/template';
import { parseTemplate } from '../format/template-schema';
import { buildMigration, LEGACY_KEYS } from './migrate-legacy';
import { DEFAULT_SETTINGS, parseSettings, SETTINGS_KEY, type Settings } from './settings';

/** chrome.storage.sync에서의 실제 키(WXT의 "sync:" 접두사를 뗀 것) */
const raw = (key: string): string => key.replace(/^sync:/, '');

export const RUNTIME_KEYS = {
  settings: raw(SETTINGS_KEY),
  legacy: [
    raw(LEGACY_KEYS.paper),
    raw(LEGACY_KEYS.customPresets),
    raw(LEGACY_KEYS.report),
    raw(LEGACY_KEYS.allowedSites),
  ],
  presetPrefix: 'preset:',
} as const;

export interface RuntimeConfig {
  settings: Settings;
  presets: { paper: Template; report: Template };
}

export type SyncGet = (keys: string[], callback: (items: Record<string, unknown> | undefined) => void) => void;

function builtinFor(side: 'paper' | 'report', id: string): Template | undefined {
  const list = side === 'paper' ? BUILTIN_PAPER_PRESETS : BUILTIN_REPORT_PRESETS;
  return list.find((preset) => preset.id === id);
}

function fallbackPreset(side: 'paper' | 'report'): Template {
  return builtinFor(side, DEFAULT_PRESET_IDS[side]) as Template;
}

function userPresetKey(id: string): string | null {
  return /^user:[\w-]{1,80}$/.test(id) ? `${RUNTIME_KEYS.presetPrefix}${id.slice('user:'.length)}` : null;
}

/** 이 키가 바뀌면 설정을 다시 읽어야 하는가 */
export function isRuntimeSettingsKey(key: string): boolean {
  return (
    key === RUNTIME_KEYS.settings ||
    (RUNTIME_KEYS.legacy as readonly string[]).includes(key) ||
    key.startsWith(RUNTIME_KEYS.presetPrefix)
  );
}

/**
 * 통합 설정과 두 활성 프리셋을 읽는다. 저장소 오류·깨진 값은 기본값으로 대신하고 실패하지 않는다.
 * 사용자 프리셋이 없어졌거나(다른 기기에서 지움) 맞지 않으면 그쪽의 기본 내장 프리셋을 쓴다.
 */
export function loadRuntimeConfig(get: SyncGet, callback: (config: RuntimeConfig) => void): void {
  get([RUNTIME_KEYS.settings, ...RUNTIME_KEYS.legacy], (items) => {
    const stored = items || {};
    const unified = parseSettings(stored[RUNTIME_KEYS.settings]);
    if (!unified) {
      const plan = buildMigration({
        paper: stored[RUNTIME_KEYS.legacy[0]],
        customPresets: stored[RUNTIME_KEYS.legacy[1]],
        report: stored[RUNTIME_KEYS.legacy[2]],
        allowedSites: stored[RUNTIME_KEYS.legacy[3]],
      });
      const imported = (side: 'paper' | 'report') => plan.presets.find((entry) => entry.activeFor === side)?.template;
      callback({
        settings: plan.settings,
        presets: {
          paper: imported('paper') ?? builtinFor('paper', plan.settings.activePreset.paper) ?? fallbackPreset('paper'),
          report:
            imported('report') ?? builtinFor('report', plan.settings.activePreset.report) ?? fallbackPreset('report'),
        },
      });
      return;
    }
    const sides = ['paper', 'report'] as const;
    const userKeys = sides.map((side) => userPresetKey(unified.activePreset[side]));
    const finish = (users: Record<string, unknown>) => {
      const resolve = (side: 'paper' | 'report', index: number): Template => {
        const id = unified.activePreset[side];
        const key = userKeys[index];
        if (key) return parseTemplate(users[key]) ?? fallbackPreset(side);
        return builtinFor(side, id) ?? fallbackPreset(side);
      };
      callback({ settings: unified, presets: { paper: resolve('paper', 0), report: resolve('report', 1) } });
    };
    const needed = userKeys.filter((key): key is string => key !== null);
    if (!needed.length) finish({});
    else get(needed, (users) => finish(users || {}));
  });
}

/** 기본 설정과 기본 프리셋(저장소를 못 읽을 때) */
export function defaultRuntimeConfig(): RuntimeConfig {
  return { settings: DEFAULT_SETTINGS, presets: { paper: fallbackPreset('paper'), report: fallbackPreset('report') } };
}
