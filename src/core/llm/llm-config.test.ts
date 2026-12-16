// 연결 설정 읽기: 자동 잠금 기본 60분(저장된 값이 없을 때), 0은 끔, 범위를 벗어나면 기본값.
import { describe, expect, it } from 'vitest';
import { DEFAULT_LLM_CONFIG, parseLlmConfig } from './llm-config';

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

it('호환 서버는 추론 끄기가 기본이고 명시적으로 끈 선택은 다시 읽어도 유지한다', () => {
  expect(DEFAULT_LLM_CONFIG.compatibleDisableReasoning).toBe(true);
  expect(parseLlmConfig({ activeExternal: 'openai_compatible' }).compatibleDisableReasoning).toBe(true);
  const config = parseLlmConfig({ compatibleDisableReasoning: false });
  expect(parseLlmConfig(config).compatibleDisableReasoning).toBe(false);
});

it('알 수 없는 제공자와 유효하지 않은 모델만 제외한다', () => {
  expect(parseLlmConfig({ models: { unknown: 'model', openai: 'a..b', anthropic: 'model' } }).models).toEqual({
    anthropic: 'model',
  });
});
