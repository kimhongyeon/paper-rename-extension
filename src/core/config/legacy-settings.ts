// legacy 저장 설정 정리와 프리셋 변환 (PLAN.md 9.4, 3.12).
// legacy 논문 filename의 safeSettings와 보고서 filename의 mergeSettings를 옮겼다(동작은 그대로). 마이그레이션(3.7)과
// legacy 기대값을 지키는 테스트가 같은 변환을 쓴다: 정리 → 새 템플릿(괄호·학과 설정을 바꿔 두었으면 인용문 토큰까지).
import { fromLegacyPaperSettings, fromLegacyReportSettings, paperCitationTemplate } from '../format/legacy-template';
import type { LegacyPaperSettings } from '../format/legacy-template';
import type { Template } from '../format/template';

type Loose = Record<string, unknown>;
interface LegacyToken {
  kind: string;
  value?: string;
  text?: string;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** legacy 논문 기본 템플릿(0.2.x) */
export const LEGACY_PAPER_DEFAULT_TEMPLATE: readonly LegacyToken[] = [
  { kind: 'field', value: 'authors' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'year' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'title' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'journal' },
  { kind: 'separator', value: 'space' },
  { kind: 'field', value: 'volumeIssue' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'publisher' },
];

// v0.1 이전 기본 템플릿. 표식(templateVersion)이 없는 예전 저장본이 이 순서면 새 기본으로 바꾼다(B9).
const OLD_PAPER_DEFAULT_TEMPLATE: readonly LegacyToken[] = [
  { kind: 'field', value: 'authors' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'title' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'journal' },
  { kind: 'separator', value: 'space' },
  { kind: 'field', value: 'volumeIssue' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'publisher' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'year' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'pages' },
];

export const LEGACY_PAPER_TEMPLATE_VERSION = 2;

const LEGACY_PAPER_DEFAULTS: Loose = {
  enabled: true,
  includePages: false,
  maxFilenameLength: 180,
  template: null,
  titleBracketMode: 'single',
  journalBracketMode: 'double',
  thesisDeptMode: 'none',
  thesisTitleBracketMode: 'double',
  useCrossref: false,
  downloadFolder: '',
};

/** legacy 논문 내장 프리셋의 이름(사용자 프리셋 이름으로 쓸 수 없었다) */
export const LEGACY_PAPER_PRESET_NAMES = ['default', 'academic', 'apa', 'chicago', 'ieee', 'year-first'] as const;

/** legacy 보고서 기본 템플릿 */
export const LEGACY_REPORT_DEFAULT_TEMPLATE: readonly LegacyToken[] = [
  { kind: 'field', value: 'agency' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'year' },
  { kind: 'separator', value: 'commaSpace' },
  { kind: 'field', value: 'reportTitle' },
];

function sameLegacyTemplate(left: unknown, right: readonly LegacyToken[]): boolean {
  if (!Array.isArray(left) || left.length !== right.length) return false;
  return left.every((token: LegacyToken, index) => {
    const other = right[index] as LegacyToken;
    return (
      token &&
      token.kind === other.kind &&
      token.value === other.value &&
      String(token.text || '') === String(other.text || '')
    );
  });
}

/** legacy 논문 safeSettings: 기본값을 채우고, 옛 기본 템플릿을 한 번 바꾸고(B9), 길이·폴더·Crossref를 정리한다 */
export function normalizeLegacyPaperSettings(settings?: unknown): Loose {
  const merged: Loose = Object.assign({}, LEGACY_PAPER_DEFAULTS, (settings as Loose) || {});
  const migrated = Number(merged.templateVersion) >= LEGACY_PAPER_TEMPLATE_VERSION;
  merged.templateVersion = LEGACY_PAPER_TEMPLATE_VERSION;
  if (
    !Array.isArray(merged.template) ||
    merged.template.length === 0 ||
    (!migrated && sameLegacyTemplate(merged.template, OLD_PAPER_DEFAULT_TEMPLATE))
  ) {
    merged.template = clone(LEGACY_PAPER_DEFAULT_TEMPLATE);
  } else {
    merged.template = (merged.template as LegacyToken[])
      .filter((token) => token && (token.kind === 'field' || token.kind === 'separator'))
      .map((token) => Object.assign({}, token));
  }
  const maxLen = Number(merged.maxFilenameLength);
  merged.maxFilenameLength =
    !Number.isFinite(maxLen) || maxLen < 40 ? 180 : Math.min(240, Math.max(40, Math.floor(maxLen)));
  merged.downloadFolder = String(merged.downloadFolder || '')
    .trim()
    .slice(0, 200);
  merged.useCrossref = merged.useCrossref === true;
  return merged;
}

/** legacy 보고서 mergeSettings: 기본값을 채우고 빈 템플릿이면 기본 템플릿 */
export function normalizeLegacyReportSettings(stored?: unknown): Loose {
  const settings: Loose = Object.assign(
    { enabled: true, template: LEGACY_REPORT_DEFAULT_TEMPLATE },
    (stored as Loose) || {},
  );
  if (!Array.isArray(settings.template) || settings.template.length === 0) {
    settings.template = clone(LEGACY_REPORT_DEFAULT_TEMPLATE);
  }
  return settings;
}

// legacy 기본값과 같은 평면 설정은 빼고 넘긴다. 새 엔진의 기본값이 같으므로, 이렇게 해야 손대지 않은 설정이 내장 프리셋과 같아진다.
const PAPER_FLAG_DEFAULTS = {
  titleBracketMode: 'single',
  journalBracketMode: 'double',
  thesisTitleBracketMode: 'double',
  thesisDeptMode: 'none',
} as const;

export function legacyPaperFlags(settings: Loose): Omit<LegacyPaperSettings, 'template' | 'includePages'> {
  const flags: Loose = {};
  for (const [key, fallback] of Object.entries(PAPER_FLAG_DEFAULTS)) {
    const value = settings[key];
    if (value !== undefined && value !== fallback) flags[key] = value;
  }
  return flags;
}

export interface LegacyPresetConversion {
  template: Template;
  /** 새 엔진에 없어 버린 필드 이름 */
  dropped: string[];
}

/**
 * 정리한 legacy 논문 설정(또는 그 템플릿·includePages를 바꾼 것) → 새 템플릿.
 * 괄호·학과 설정을 바꿔 두었으면 인용문 토큰(citation)도 둔다(템플릿이 비었을 때의 폴백과 팝업의 인용문이 legacy와 같게).
 * @param flagsFrom 괄호·학과 설정을 읽을 설정(사용자 프리셋은 템플릿만 갖고 설정은 지금의 논문 설정을 따랐다)
 */
export function presetFromLegacyPaper(
  settings: { template?: unknown; includePages?: unknown },
  flagsFrom: Loose,
  meta: { id?: string; name?: string } = {},
): LegacyPresetConversion {
  const flags = legacyPaperFlags(flagsFrom);
  const conversion = fromLegacyPaperSettings(
    { template: settings.template, includePages: settings.includePages, ...flags },
    meta,
  );
  const citation = Object.keys(flags).length ? { citation: paperCitationTemplate(flags).byType } : {};
  return { template: { ...conversion.template, ...citation }, dropped: conversion.dropped };
}

/** 정리한 legacy 보고서 설정 → 새 템플릿(보고서는 유형별 템플릿이 없어 byType.default만) */
export function presetFromLegacyReport(
  settings: { template?: unknown },
  meta: { id?: string; name?: string } = {},
): LegacyPresetConversion {
  const conversion = fromLegacyReportSettings({ template: settings.template }, meta);
  return {
    template: { ...conversion.template, byType: { default: conversion.template.byType.default } },
    dropped: conversion.dropped,
  };
}
