// 5.2b(PLAN.md 11.1, 11.4.1): LLM 실패 이유마다 화면 문구가 있다(ko·en).
import { afterEach, describe, expect, it } from 'vitest';
import type { LlmRunReason } from '../../../src/core/llm/run-task';
import { llmReasonMessage } from '../../../src/ui/llm/reason';
import { useUiLanguage } from '../../helpers/fake-i18n';

const REASONS: LlmRunReason[] = [
  'unsupported',
  'unsupported-language',
  'needs-download',
  'downloading',
  'locked',
  'not-configured',
  'error',
  'invalid-output',
  'too-long',
  'no-vision',
  'aborted',
  'unknown-task',
  'invalid-input',
];

afterEach(() => useUiLanguage('ko'));

describe('llmReasonMessage', () => {
  it('한국어 거부는 외부 모델 연결을 안내한다(11.4.1)', () => {
    expect(llmReasonMessage('unsupported-language')).toBe(
      '내장 AI 모델이 아직 한국어를 지원하지 않습니다. 외부 AI 모델을 연결하면 사용할 수 있습니다.',
    );
  });

  it.each(['ko', 'en'] as const)('모든 이유에 문구가 있다(%s)', (language) => {
    useUiLanguage(language);
    const messages = REASONS.map(llmReasonMessage);
    for (const message of messages) expect(message.trim()).not.toBe('');
    expect(new Set(messages).size).toBe(REASONS.length);
    if (language === 'en') for (const message of messages) expect(message).not.toMatch(/[가-힣]/);
  });
});
