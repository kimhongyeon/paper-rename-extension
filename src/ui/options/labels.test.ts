import { describe, expect, it } from 'vitest';
import { saveFailureMessage, visibleText } from './labels';

describe('양식 편집기 표시', () => {
  it('빈 텍스트도 구별할 수 있게 표시한다', () => {
    expect(visibleText('')).toBeTruthy();
    expect(visibleText(' ')).toBe('␣');
  });

  it('저장 실패 원인과 저장소 상세 오류를 안내한다', () => {
    const reasons = ['invalid', 'limit', 'too-large', 'quota', 'storage'] as const;
    const messages = reasons.map((reason) => saveFailureMessage({ ok: false, reason }));
    expect(messages.every(Boolean)).toBe(true);
    expect(new Set(messages).size).toBe(reasons.length);
    expect(saveFailureMessage({ ok: false, reason: 'storage', message: 'offline' })).toContain('offline');
  });
});
