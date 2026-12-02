// legacy 설정 → 통합 설정 마이그레이션 (PLAN.md 9.4, 3.7).
// 처음 실행할 때(sync:settings가 없을 때) 한 번 옛 키를 읽어 바꾼다. 옛 키는 한 버전 동안 지우지 않는다.
// - paperRenameSettings: 켜짐(enabled.paper), 파일명 길이, 폴더, Crossref. 템플릿과 평면 설정(괄호 모드·쪽수·학과)은
//   새 템플릿으로 바꿔 내장 프리셋과 같으면 그 ID를, 다르면 "가져온 프리셋"이라는 사용자 프리셋을 만들어 그 ID를 쓴다.
// - paperRenameCustomPresets: 각각 같은 이름의 사용자 프리셋으로(지금의 평면 설정을 함께 적용).
// - archReportSettings: 켜짐(enabled.report), 템플릿은 논문과 같은 방식으로.
// - allowedSites(2단계): 옮기지 않는다. 그 키(sync:allowedSites)가 그대로 원본이다(3.11).
// 템플릿 변환에서 버린 필드(새 엔진에 없는 이름)는 결과의 dropped에 적는다.
// 3.12: legacy 설정 정리·변환은 core/config/legacy-settings에 있다(legacy 테스트도 같은 변환을 쓴다).
import { BUILTIN_PAPER_PRESETS, BUILTIN_REPORT_PRESETS } from '../format/presets';
import type { Template, TypedTokens } from '../format/template';
import { deleteUserPreset, saveUserPreset, type SaveResult } from '../storage/user-presets';
import { sanitizeCustomPresets } from './custom-presets';
import {
  LEGACY_PAPER_PRESET_NAMES,
  normalizeLegacyPaperSettings,
  normalizeLegacyReportSettings,
  presetFromLegacyPaper,
  presetFromLegacyReport,
} from './legacy-settings';
import {
  DEFAULT_SETTINGS,
  MAX_FILENAME_LENGTH,
  parseSettings,
  SETTINGS_KEY,
  settingsItem,
  type Settings,
} from './settings';
import { storage } from 'wxt/utils/storage';
import { localMessage } from './app';

export const LEGACY_KEYS = {
  paper: 'sync:paperRenameSettings',
  customPresets: 'sync:paperRenameCustomPresets',
  report: 'sync:archReportSettings',
} as const;

// 옛 설정에서 만든 사용자 프리셋의 이름. 4.12: 만들 때의 화면 언어로 짓는다(저장된 뒤에는 사용자 이름이라 그대로 둔다).
// 여기의 값은 화면 문자열을 못 읽을 때의 대신 값이고 src/locales/ko.yml과 같다(tests/unit/ui/i18n).
export const IMPORTED_PAPER_PRESET_NAME = '가져온 프리셋';
export const IMPORTED_REPORT_PRESET_NAME = '가져온 보고서 프리셋';

export interface LegacyStored {
  paper?: unknown;
  customPresets?: unknown;
  report?: unknown;
}

/** 키 순서와 상관없이 같은 구조인가 */
function sameTokens(left: TypedTokens, right: TypedTokens): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value as object)
              .sort()
              .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
          )
        : value;
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function matchBuiltin(byType: TypedTokens, builtins: readonly Template[]): string | null {
  const found = builtins.find((preset) => sameTokens(preset.byType, byType));
  return found ? found.id : null;
}

export interface MigrationPlan {
  settings: Settings;
  /** 만들 사용자 프리셋. activeFor가 있으면 저장 뒤 그 쪽의 activePreset을 이 프리셋 ID로 바꾼다 */
  presets: Array<{ template: Template; activeFor?: 'paper' | 'report' }>;
  /** 새 엔진에 없어 버린 필드 이름 */
  dropped: string[];
}

/** 옛 저장값 → 새 설정과 만들 프리셋(저장소를 건드리지 않는다) */
export function buildMigration(stored: LegacyStored): MigrationPlan {
  const dropped = new Set<string>();
  const presets: MigrationPlan['presets'] = [];
  const paper = normalizeLegacyPaperSettings(stored.paper);

  const paperConversion = presetFromLegacyPaper(paper, paper);
  paperConversion.dropped.forEach((name) => dropped.add(name));
  const paperActive = matchBuiltin(paperConversion.template.byType, BUILTIN_PAPER_PRESETS);
  if (!paperActive) {
    presets.push({
      template: {
        ...paperConversion.template,
        id: 'draft',
        name: localMessage('importedPaperPreset', IMPORTED_PAPER_PRESET_NAME),
      },
      activeFor: 'paper',
    });
  }

  const custom = sanitizeCustomPresets(stored.customPresets, [...LEGACY_PAPER_PRESET_NAMES]);
  for (const [name, preset] of Object.entries(custom)) {
    const conversion = presetFromLegacyPaper(preset, paper);
    conversion.dropped.forEach((field) => dropped.add(field));
    presets.push({ template: { ...conversion.template, id: 'draft', name } });
  }

  const report = normalizeLegacyReportSettings(stored.report);
  const reportConversion = presetFromLegacyReport(report);
  reportConversion.dropped.forEach((name) => dropped.add(name));
  const reportActive = matchBuiltin(reportConversion.template.byType, BUILTIN_REPORT_PRESETS);
  if (!reportActive) {
    presets.push({
      template: {
        ...reportConversion.template,
        id: 'draft',
        name: localMessage('importedReportPreset', IMPORTED_REPORT_PRESET_NAME),
      },
      activeFor: 'report',
    });
  }

  const maxLength = Number(paper.maxFilenameLength);
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    enabled: { paper: paper.enabled !== false, report: report.enabled !== false },
    maxFilenameLength:
      Number.isInteger(maxLength) && maxLength >= MAX_FILENAME_LENGTH.min && maxLength <= MAX_FILENAME_LENGTH.max
        ? maxLength
        : MAX_FILENAME_LENGTH.default,
    downloadFolder: String(paper.downloadFolder ?? '').slice(0, 200),
    useCrossref: paper.useCrossref === true,
    activePreset: {
      paper: paperActive ?? DEFAULT_SETTINGS.activePreset.paper,
      report: reportActive ?? DEFAULT_SETTINGS.activePreset.report,
    },
  };
  return { settings, presets, dropped: Array.from(dropped) };
}

export interface MigrationResult {
  migrated: boolean;
  settings: Settings;
  created: Template[];
  failures: SaveResult[];
  dropped: string[];
}

/**
 * 통합 설정이 없으면 옛 키에서 만든다. 이미 있으면 아무것도 하지 않는다.
 * 프리셋을 먼저 저장하고 설정을 마지막에 쓴다. 설정을 쓰지 못하면 방금 만든 프리셋을 지워 다음 실행에서 다시 하게 한다.
 */
export async function migrateLegacySettings(): Promise<MigrationResult> {
  const existing = parseSettings(await storage.getItem(SETTINGS_KEY));
  if (existing) return { migrated: false, settings: existing, created: [], failures: [], dropped: [] };
  const [paper, customPresets, report] = await Promise.all([
    storage.getItem(LEGACY_KEYS.paper),
    storage.getItem(LEGACY_KEYS.customPresets),
    storage.getItem(LEGACY_KEYS.report),
  ]);
  const plan = buildMigration({ paper, customPresets, report });
  const created: Template[] = [];
  const failures: SaveResult[] = [];
  const settings: Settings = { ...plan.settings, activePreset: { ...plan.settings.activePreset } };
  for (const { template, activeFor } of plan.presets) {
    const result = await saveUserPreset(template);
    if (!result.ok) {
      failures.push(result);
      continue;
    }
    created.push(result.preset);
    if (activeFor) settings.activePreset[activeFor] = result.preset.id;
  }
  try {
    await settingsItem.setValue(settings);
  } catch (error) {
    await Promise.all(created.map((preset) => deleteUserPreset(preset.id).catch(() => undefined)));
    throw error;
  }
  return { migrated: true, settings, created, failures, dropped: plan.dropped };
}
