import { describe, expect, it } from 'vitest';
import { defaultPanelFor } from '../../../src/core/ui/popup-panel';

describe('defaultPanelFor', () => {
  it('보고서 사이트면 보고서 화면을 연다', () => {
    expect(defaultPanelFor('https://www.heritage.go.kr/x')).toBe('report');
    expect(defaultPanelFor('https://www.e-minwon.go.kr/x')).toBe('report');
  });
  it('그 밖에는 논문 화면을 연다', () => {
    expect(defaultPanelFor('https://www.riss.kr/x')).toBe('paper');
    expect(defaultPanelFor('chrome://extensions')).toBe('paper');
    expect(defaultPanelFor(undefined)).toBe('paper');
  });
});
