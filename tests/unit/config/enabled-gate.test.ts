// 3.10: 콘텐츠 스크립트의 켜짐 판정(zod 없이 통합 설정의 enabled만 본다).
import { describe, expect, it } from 'vitest';
import { enabledFrom, gateKeys, touchesGate } from '../../../src/core/config/enabled-gate';

describe('enabledFrom', () => {
  it('통합 설정의 값이 옛 키보다 우선한다', () => {
    expect(
      enabledFrom({ settings: { enabled: { paper: false } }, paperRenameSettings: { enabled: true } }, 'paper'),
    ).toBe(false);
    expect(
      enabledFrom({ settings: { enabled: { report: true } }, archReportSettings: { enabled: false } }, 'report'),
    ).toBe(true);
  });

  it('통합 설정이 없거나 값이 boolean이 아니면 옛 키를 본다', () => {
    expect(enabledFrom({ archReportSettings: { enabled: false } }, 'report')).toBe(false);
    expect(
      enabledFrom({ settings: { enabled: { paper: 'no' } }, paperRenameSettings: { enabled: false } }, 'paper'),
    ).toBe(false);
    expect(enabledFrom({ settings: 'broken', paperRenameSettings: {} }, 'paper')).toBe(true);
  });

  it('아무것도 없거나 못 읽었으면 켜진 것으로 본다', () => {
    expect(enabledFrom(undefined, 'paper')).toBe(true);
    expect(enabledFrom({}, 'report')).toBe(true);
  });

  it('한쪽 값은 다른 쪽에 영향이 없다', () => {
    expect(enabledFrom({ settings: { enabled: { paper: false, report: true } } }, 'report')).toBe(true);
  });
});

it('gateKeys·touchesGate: 통합 설정과 사이트별 설정, 해당 기능의 옛 키를 본다', () => {
  expect(gateKeys('paper')).toEqual(['settings', 'paperRenameSettings', 'disabledBuiltinSites']);
  expect(touchesGate({ settings: {} }, 'report')).toBe(true);
  expect(touchesGate({ paperRenameSettings: {} }, 'report')).toBe(false);
  expect(touchesGate({ archReportSettings: {} }, 'report')).toBe(true);
  expect(touchesGate(undefined, 'paper')).toBe(false);
});
