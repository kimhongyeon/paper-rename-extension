import { expect, it, vi } from 'vitest';
import { actionTitle, APP_NAME } from './app';

it('번역 API가 중단되면 기본 확장 이름과 꺼짐 안내를 쓴다', () => {
  vi.stubGlobal('chrome', {
    i18n: {
      getMessage() {
        throw new Error('invalid context');
      },
    },
  });
  try {
    expect(actionTitle(true)).toBe(APP_NAME + ' - 꺼짐');
  } finally {
    vi.unstubAllGlobals();
  }
});
