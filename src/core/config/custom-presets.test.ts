import { describe, expect, it } from 'vitest';
import { CUSTOM_PRESETS_MAX, checkPresetName, sanitizeCustomPresets, sanitizeCustomPreset } from './custom-presets';

const BUILTINS = ['basic', 'apa', 'compact'];
const preset = { template: [{ kind: 'field', value: 'title' }], includePages: false };

describe('checkPresetName (PLAN.md S13)', () => {
  it('Object.prototype에 있는 이름을 내장 프리셋으로 오인하지 않는다', () => {
    expect(checkPresetName('toString', BUILTINS)).toEqual({ ok: true, name: 'toString' });
    expect(checkPresetName('hasOwnProperty', BUILTINS)).toEqual({ ok: true, name: 'hasOwnProperty' });
  });
  it('원형을 건드리는 이름과 예약어, 내장 프리셋 이름은 받지 않는다', () => {
    for (const name of ['__proto__', 'constructor', 'prototype', 'custom']) {
      expect(checkPresetName(name, BUILTINS)).toEqual({ ok: false, reason: 'reserved' });
    }
    expect(checkPresetName(' apa ', BUILTINS)).toEqual({ ok: false, reason: 'builtin' });
  });
  it('길이는 앞뒤 공백을 뺀 1~40자, 제어 문자는 쓸 수 없다', () => {
    expect(checkPresetName('   ', BUILTINS)).toEqual({ ok: false, reason: 'empty' });
    expect(checkPresetName(undefined, BUILTINS)).toEqual({ ok: false, reason: 'empty' });
    expect(checkPresetName('가'.repeat(40), BUILTINS).ok).toBe(true);
    expect(checkPresetName('가'.repeat(41), BUILTINS)).toEqual({ ok: false, reason: 'too-long' });
    expect(checkPresetName('a\nb', BUILTINS)).toEqual({ ok: false, reason: 'control' });
    expect(checkPresetName('  학위논문용  ', BUILTINS)).toEqual({ ok: true, name: '학위논문용' });
  });
});

describe('sanitizeCustomPresets', () => {
  it('저장된 값에서 이름·내용이 맞지 않는 항목을 버리고 원형 없는 객체를 돌려준다', () => {
    const stored = JSON.parse(
      JSON.stringify({
        좋음: preset,
        apa: preset,
        ' 공백 ': preset,
        빈템플릿: { template: [], includePages: true },
        이상한토큰: { template: [{ kind: 'text', value: 'x' }, null, 'field'] },
        긴: { template: 'nope' },
      }),
    );
    // JSON.parse로 읽은 저장값에는 __proto__가 자기 속성으로 들어올 수 있다
    Object.defineProperty(stored, '__proto__', { value: preset, enumerable: true });
    const result = sanitizeCustomPresets(stored, BUILTINS);
    expect(Object.getPrototypeOf(result)).toBeNull();
    expect(Object.keys(result)).toEqual(['좋음']);
    expect(result['좋음']).toEqual({ template: [{ kind: 'field', value: 'title' }], includePages: false });
  });
  it('토큰은 필요한 속성만 남기고, 개수 상한을 지킨다', () => {
    const stored: Record<string, unknown> = {};
    for (let i = 0; i < CUSTOM_PRESETS_MAX + 5; i++) {
      stored[`p${i}`] = {
        template: [{ kind: 'separator', value: 'custom', text: '·', onclick: 'x' }],
        includePages: 1,
      };
    }
    const result = sanitizeCustomPresets(stored, BUILTINS);
    expect(Object.keys(result)).toHaveLength(CUSTOM_PRESETS_MAX);
    expect(result.p0).toEqual({ template: [{ kind: 'separator', value: 'custom', text: '·' }], includePages: false });
  });
  it('객체가 아니면 빈 묶음', () => {
    expect(Object.keys(sanitizeCustomPresets(null, BUILTINS))).toEqual([]);
    expect(Object.keys(sanitizeCustomPresets([preset], BUILTINS))).toEqual([]);
  });
});

it('빈 프리셋 항목은 건너뛴다', () => {
  expect(sanitizeCustomPreset(null)).toBeNull();
});
