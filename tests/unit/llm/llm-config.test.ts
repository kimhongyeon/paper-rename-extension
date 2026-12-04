// 연결 설정 읽기: 자동 잠금 기본 60분(저장된 값이 없을 때), 0은 끔, 범위를 벗어나면 기본값.
import { describe, expect, it } from 'vitest';
import { DEFAULT_LLM_CONFIG, parseLlmConfig } from '../../../src/core/llm/llm-config';

describe('parseLlmConfig 자동 잠금', () => {
  it.each([
    [undefined, 60],
    [{}, 60],
    [{ autoLockMinutes: 0 }, 0],
    [{ autoLockMinutes: 15 }, 15],
    [{ autoLockMinutes: 1440 }, 1440],
    [{ autoLockMinutes: 1441 }, 60],
    [{ autoLockMinutes: -1 }, 60],
    [{ autoLockMinutes: 2.5 }, 60],
    [{ autoLockMinutes: 'x' }, 60],
  ])('%j → %i분', (raw, minutes) => {
    expect(parseLlmConfig(raw).autoLockMinutes).toBe(minutes);
  });

  it('기본 설정도 60분', () => {
    expect(DEFAULT_LLM_CONFIG.autoLockMinutes).toBe(60);
  });
});
