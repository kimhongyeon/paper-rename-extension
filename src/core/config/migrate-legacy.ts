// legacy 설정 → 통합 설정 마이그레이션 (PLAN.md 9.4, 3.7).
// 처음 실행할 때(sync:settings가 없을 때) 한 번 옛 키를 읽어 바꾼다. 옛 키는 한 버전 동안 지우지 않는다.
// - paperRenameSettings: 켜짐(enabled.paper), 파일명 길이, 폴더, Crossref. 템플릿과 평면 설정(괄호 모드·쪽수·학과)은
//   새 템플릿으로 바꿔 내장 프리셋과 같으면 그 ID를, 다르면 "가져온 프리셋"이라는 사용자 프리셋을 만들어 그 ID를 쓴다.
// - paperRenameCustomPresets: 각각 같은 이름의 사용자 프리셋으로(지금의 평면 설정을 함께 적용).
// - archReportSettings: 켜짐(enabled.report), 템플릿은 논문과 같은 방식으로.
// - allowedSites(2단계): 그대로.
// 템플릿 변환에서 버린 필드(새 엔진에 없는 이름)는 결과의 dropped에 적는다.
// 2.18 이후 원칙대로 legacy 모듈(filename)을 직접 쓴다. 3.12에서 legacy가 지워지기 전에 정리 규칙을 옮긴다.
import {
  fromLegacyPaperSettings,
  fromLegacyReportSettings,
  paperCitationTemplate,
  type LegacyPaperSettings,
} from '../format/legacy-template';
import { BUILTIN_PAPER_PRESETS, BUILTIN_REPORT_PRESETS } from '../format/presets';
import type { Template, TypedTokens } from '../format/template';
import { normalizeAllowedSites } from '../sites/site-policy';
import { deleteUserPreset, saveUserPreset, type SaveResult } from '../storage/user-presets';
import { sanitizeCustomPresets } from './custom-presets';
import {
  DEFAULT_SETTINGS,
  MAX_FILENAME_LENGTH,
  parseSettings,
  SETTINGS_KEY,
  settingsItem,
  type Settings,
} from './settings';
import { safeSettings as legacyPaperSafeSettings } from '../../legacy/paper/filename';
import { mergeSettings as legacyReportMergeSettings } from '../../legacy/report/filename';
import { PRESETS as LEGACY_PAPER_PRESETS } from '../../legacy/paper/presets';
import { storage } from 'wxt/utils/storage';

export const LEGACY_KEYS = {
  paper: 'sync:paperRenameSettings',
  customPresets: 'sync:paperRenameCustomPresets',
  report: 'sync:archReportSettings',
  allowedSites: 'sync:allowedSites',
} as const;

export const IMPORTED_PAPER_PRESET_NAME = '가져온 프리셋';
export const IMPORTED_REPORT_PRESET_NAME = '가져온 보고서 프리셋';

export interface LegacyStored {
  paper?: unknown;
  customPresets?: unknown;
  report?: unknown;
  allowedSites?: unknown;
}

type PaperSettingsLike = LegacyPaperSettings & {
  enabled?: unknown;
  maxFilenameLength?: unknown;
  downloadFolder?: unknown;
  useCrossref?: unknown;
};

const paperSafeSettings = legacyPaperSafeSettings as unknown as (settings: unknown) => PaperSettingsLike;
const reportMergeSettings = legacyReportMergeSettings as unknown as (stored: unknown) => {
  enabled?: unknown;
  template?: unknown;
};

// legacy 기본값과 같은 평면 설정은 빼고 넘긴다. 새 엔진의 기본값이 같으므로, 이렇게 해야 손대지 않은 설정이 내장 프리셋과 같아진다.
const PAPER_FLAG_DEFAULTS = {
  titleBracketMode: 'single',
  journalBracketMode: 'double',
  thesisTitleBracketMode: 'double',
  thesisDeptMode: 'none',
} as const;

function paperFlags(settings: PaperSettingsLike): Omit<LegacyPaperSettings, 'template' | 'includePages'> {
  const flags: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(PAPER_FLAG_DEFAULTS)) {
    const value = (settings as Record<string, unknown>)[key];
    if (value !== undefined && value !== fallback) flags[key] = value;
  }
  return flags;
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
  const paper = paperSafeSettings(stored.paper);
  const flags = paperFlags(paper);

  const paperConversion = fromLegacyPaperSettings({
    template: paper.template,
    includePages: paper.includePages,
    ...flags,
  });
  paperConversion.dropped.forEach((name) => dropped.add(name));
  const paperActive = matchBuiltin(paperConversion.template.byType, BUILTIN_PAPER_PRESETS);
  // 3.10: 괄호·학과 설정을 바꿔 두었으면 인용문(템플릿이 비었을 때의 파일명 폴백, 팝업의 인용문 복사)에도 그대로 쓴다.
  const citation = Object.keys(flags).length ? { citation: paperCitationTemplate(flags).byType } : {};
  if (!paperActive) {
    presets.push({
      template: { ...paperConversion.template, ...citation, id: 'draft', name: IMPORTED_PAPER_PRESET_NAME },
      activeFor: 'paper',
    });
  }

  const custom = sanitizeCustomPresets(stored.customPresets, Object.keys(LEGACY_PAPER_PRESETS));
  for (const [name, preset] of Object.entries(custom)) {
    const conversion = fromLegacyPaperSettings({
      template: preset.template,
      includePages: preset.includePages,
      ...flags,
    });
    conversion.dropped.forEach((field) => dropped.add(field));
    presets.push({ template: { ...conversion.template, ...citation, id: 'draft', name } });
  }

  const report = reportMergeSettings(stored.report);
  const reportConversion = fromLegacyReportSettings({ template: report.template });
  reportConversion.dropped.forEach((name) => dropped.add(name));
  // 보고서 프리셋은 byType.default만 쓴다(변환기는 report 칸에도 같은 토큰을 넣는다).
  const reportActive = matchBuiltin({ default: reportConversion.template.byType.default }, BUILTIN_REPORT_PRESETS);
  if (!reportActive) {
    // 보고서 프리셋은 byType.default만 쓴다(유형별 템플릿이 없다).
    const tokens = reportConversion.template.byType.default;
    presets.push({
      template: { id: 'draft', name: IMPORTED_REPORT_PRESET_NAME, locale: 'ko', byType: { default: tokens } },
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
    allowedSites: normalizeAllowedSites(stored.allowedSites).slice(0, 200),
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
  const [paper, customPresets, report, allowedSites] = await Promise.all([
    storage.getItem(LEGACY_KEYS.paper),
    storage.getItem(LEGACY_KEYS.customPresets),
    storage.getItem(LEGACY_KEYS.report),
    storage.getItem(LEGACY_KEYS.allowedSites),
  ]);
  const plan = buildMigration({ paper, customPresets, report, allowedSites });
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
