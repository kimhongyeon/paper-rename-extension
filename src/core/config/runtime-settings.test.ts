// 3.10: 백그라운드의 설정 읽기(통합 설정 → 없으면 옛 키를 마이그레이션 규칙으로).
import { describe, expect, it } from 'vitest';
import { isRuntimeSettingsKey, loadRuntimeConfig, type SyncGet } from './runtime-settings';
import { DEFAULT_SETTINGS } from './settings';
import { IMPORTED_PAPER_PRESET_NAME } from './migrate-legacy';

function getter(store: Record<string, unknown>, reads: string[][] = []): SyncGet {
  return (keys, callback) => {
    reads.push(keys);
    callback(Object.fromEntries(keys.filter((key) => key in store).map((key) => [key, structuredClone(store[key])])));
  };
}

function load(store: Record<string, unknown>, reads?: string[][]) {
  let result: ReturnType<typeof structuredClone> | undefined;
  loadRuntimeConfig(getter(store, reads), (config) => {
    result = config;
  });
  // 콜백식 저장소가 동기로 답하면 같은 틱에 끝난다(백그라운드의 기존 결정 흐름이 기대한다).
  expect(result).toBeDefined();
  return result as Parameters<Parameters<typeof loadRuntimeConfig>[1]>[0];
}

describe('loadRuntimeConfig', () => {
  it('아무것도 없으면 기본 설정과 기본 프리셋', () => {
    const config = load({});
    expect(config.settings).toEqual(DEFAULT_SETTINGS);
    expect(config.presets.paper.id).toBe('builtin:default');
    expect(config.presets.report.id).toBe('builtin:report-citation');
  });

  it('통합 설정이 있으면 옛 키는 보지 않는다', () => {
    const config = load({
      settings: { ...DEFAULT_SETTINGS, useCrossref: true },
      paperRenameSettings: { enabled: false, useCrossref: false },
    });
    expect(config.settings.enabled.paper).toBe(true);
    expect(config.settings.useCrossref).toBe(true);
  });

  it('통합 설정이 깨졌으면 옛 키에서 만든다', () => {
    const config = load({ settings: { enabled: 'yes' }, paperRenameSettings: { enabled: false } });
    expect(config.settings.enabled).toEqual({ paper: false, report: true });
  });

  it('옛 키의 바꾼 템플릿은 가져온 프리셋으로 바로 쓴다(마이그레이션이 끝나기 전)', () => {
    const config = load({
      paperRenameSettings: {
        template: [
          { kind: 'field', value: 'year' },
          { kind: 'separator', value: 'space' },
          { kind: 'field', value: 'title' },
        ],
      },
    });
    expect(config.presets.paper.name).toBe(IMPORTED_PAPER_PRESET_NAME);
    expect(config.presets.paper.byType.default.map((token) => token.kind)).toEqual(['field', 'text', 'field']);
  });

  it('사용자 프리셋은 그 항목만 한 번 더 읽는다', () => {
    const reads: string[][] = [];
    const preset = {
      id: 'user:abc-123',
      name: '내 양식',
      locale: 'ko',
      byType: { default: [{ kind: 'field', field: 'title' }] },
    };
    const config = load(
      {
        settings: { ...DEFAULT_SETTINGS, activePreset: { paper: preset.id, report: 'builtin:report-title' } },
        'preset:abc-123': preset,
      },
      reads,
    );
    expect(config.presets.paper).toEqual(preset);
    expect(config.presets.report.id).toBe('builtin:report-title');
    expect(reads).toHaveLength(2);
    expect(reads[1]).toEqual(['preset:abc-123']);
  });

  it('사용자 프리셋이 검사에 걸리면 기본 내장 프리셋', () => {
    const config = load({
      settings: { ...DEFAULT_SETTINGS, activePreset: { paper: 'user:abc', report: 'user:def' } },
      'preset:abc': { id: 'user:abc', name: '', locale: 'ko', byType: {} },
    });
    expect(config.presets.paper.id).toBe('builtin:default');
    expect(config.presets.report.id).toBe('builtin:report-citation');
  });

  it('이상한 ID로 다른 키를 읽지 않는다', () => {
    const reads: string[][] = [];
    load({ settings: { ...DEFAULT_SETTINGS, activePreset: { paper: 'user:../settings', report: 'x' } } }, reads);
    expect(reads).toHaveLength(1);
  });

  it('저장소를 못 읽으면 기본값', () => {
    let done = false;
    loadRuntimeConfig(
      (_keys, callback) => callback(undefined),
      (config) => {
        expect(config.settings).toEqual(DEFAULT_SETTINGS);
        done = true;
      },
    );
    expect(done).toBe(true);
  });
});

it('isRuntimeSettingsKey: 통합 설정·옛 키·프리셋 항목', () => {
  expect(isRuntimeSettingsKey('settings')).toBe(true);
  expect(isRuntimeSettingsKey('archReportSettings')).toBe(true);
  expect(isRuntimeSettingsKey('preset:abc')).toBe(true);
  expect(isRuntimeSettingsKey('presetIndex')).toBe(false);
  expect(isRuntimeSettingsKey('paperRenamePageContexts')).toBe(false);
});

it('동기화 도중 사용자 양식을 읽지 못하면 내장 양식을 쓴다', () => {
  loadRuntimeConfig(
    (keys, done) =>
      done(
        keys.includes('settings')
          ? { settings: { ...DEFAULT_SETTINGS, activePreset: { paper: 'user:abc', report: 'user:def' } } }
          : undefined,
      ),
    (config) => {
      expect(config.presets.paper.id).toBe('builtin:default');
      expect(config.presets.report.id).toBe('builtin:report-citation');
    },
  );
});
