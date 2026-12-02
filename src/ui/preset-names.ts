// 4.12: 내장 프리셋의 화면 이름. 저장된 이름(Template.name)은 한국어 그대로 두고, 화면에는 화면 언어의 이름을 보인다.
// 내장 ID마다 키가 있어야 한다(tests/unit/ui/i18n). 사용자 프리셋은 사용자가 지은 이름을 그대로 보인다.
import type { Template } from '../core/format/template';
import { t } from './i18n';

const BUILTIN_KEYS: Record<string, string> = {
  'builtin:default': 'presets.default',
  'builtin:academic': 'presets.academic',
  'builtin:apa': 'presets.apa',
  'builtin:chicago': 'presets.chicago',
  'builtin:ieee': 'presets.ieee',
  'builtin:year-first': 'presets.yearFirst',
  'builtin:report-citation': 'presets.reportCitation',
  'builtin:report-title': 'presets.reportTitle',
  'builtin:report-archive': 'presets.reportArchive',
  'builtin:report-permit': 'presets.reportPermit',
};

export function builtinPresetKey(id: string): string | undefined {
  return BUILTIN_KEYS[id];
}

/** 화면에 보일 프리셋 이름: 내장 프리셋은 화면 언어로, 사용자 프리셋은 지은 이름 그대로 */
export function presetDisplayName(preset: Pick<Template, 'id' | 'name'>): string {
  const key = builtinPresetKey(preset.id);
  return key ? t(key as never) : preset.name;
}
