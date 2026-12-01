// 사용자 프리셋 이름과 저장된 프리셋을 검사한다 (PLAN.md S13, 2.13).
// - 원본은 PRESETS[이름]으로 내장 프리셋과 겹치는지 봤다. 'toString'처럼 Object.prototype에 있는 이름도
//   내장 프리셋으로 오인했고, '__proto__'로 저장하면 객체의 원형이 바뀌어 프리셋이 사라졌다.
// - 이제 자기 속성만 보고(Object.hasOwn), 원형을 건드리는 이름은 받지 않으며, 프리셋 묶음은 원형 없는 객체에 담는다.

export const PRESET_NAME_MAX_CHARS = 40;
/** chrome.storage.sync 한 항목(8KB) 안에 들어가도록 프리셋 개수를 제한한다. */
export const CUSTOM_PRESETS_MAX = 30;
/** 프리셋 하나의 템플릿 토큰 수 상한 */
export const PRESET_TEMPLATE_MAX_TOKENS = 40;

const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype', 'custom']);
// 제어 문자(줄바꿈 포함)는 이름에 쓰지 않는다.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

export type PresetNameCheck =
  { ok: true; name: string } | { ok: false; reason: 'empty' | 'too-long' | 'control' | 'reserved' | 'builtin' };

export type PresetToken = { kind: 'field' | 'separator'; value: string; text?: string };
export type CustomPreset = { template: PresetToken[]; includePages: boolean };
export type CustomPresets = Record<string, CustomPreset>;

/** 새 프리셋 이름을 검사한다. builtinNames는 내장 프리셋 이름 목록이다. */
export function checkPresetName(raw: unknown, builtinNames: Iterable<string>): PresetNameCheck {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) return { ok: false, reason: 'empty' };
  if ([...name].length > PRESET_NAME_MAX_CHARS) return { ok: false, reason: 'too-long' };
  if (CONTROL_CHARS.test(name)) return { ok: false, reason: 'control' };
  if (RESERVED_NAMES.has(name)) return { ok: false, reason: 'reserved' };
  for (const builtin of builtinNames) {
    if (builtin === name) return { ok: false, reason: 'builtin' };
  }
  return { ok: true, name };
}

export function presetNameMessage(reason: Exclude<PresetNameCheck, { ok: true }>['reason']): string {
  switch (reason) {
    case 'too-long':
      return `프리셋 이름은 ${PRESET_NAME_MAX_CHARS}자까지 쓸 수 있습니다.`;
    case 'control':
      return '프리셋 이름에 줄바꿈이나 제어 문자를 쓸 수 없습니다.';
    case 'reserved':
    case 'builtin':
      return '기본 프리셋 이름이나 예약된 이름과 겹칠 수 없습니다.';
    default:
      return '프리셋 이름을 입력해 주세요.';
  }
}

/** 원형이 없는 빈 프리셋 묶음 */
export function emptyCustomPresets(): CustomPresets {
  return Object.create(null) as CustomPresets;
}

function sanitizeToken(token: unknown): PresetToken | null {
  if (!token || typeof token !== 'object') return null;
  const { kind, value, text } = token as Record<string, unknown>;
  if ((kind !== 'field' && kind !== 'separator') || typeof value !== 'string' || !value || value.length > 40) {
    return null;
  }
  const clean: PresetToken = { kind, value };
  if (typeof text === 'string' && text) clean.text = text.slice(0, 40);
  return clean;
}

/** 프리셋 하나를 검사해 깨끗한 사본을 돌려준다. 쓸 토큰이 없으면 null. */
export function sanitizeCustomPreset(raw: unknown): CustomPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const { template, includePages } = raw as Record<string, unknown>;
  if (!Array.isArray(template)) return null;
  const tokens = template
    .slice(0, PRESET_TEMPLATE_MAX_TOKENS)
    .map(sanitizeToken)
    .filter((token): token is PresetToken => token !== null);
  if (!tokens.length) return null;
  return { template: tokens, includePages: includePages === true };
}

/** 저장소에서 읽은 프리셋 묶음을 검사한다. 이름이나 내용이 맞지 않는 항목은 버린다. */
export function sanitizeCustomPresets(raw: unknown, builtinNames: Iterable<string>): CustomPresets {
  const result = emptyCustomPresets();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const builtins = [...builtinNames];
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= CUSTOM_PRESETS_MAX) break;
    const check = checkPresetName(key, builtins);
    if (!check.ok || check.name !== key) continue;
    const preset = sanitizeCustomPreset(value);
    if (!preset) continue;
    result[key] = preset;
    count++;
  }
  return result;
}
