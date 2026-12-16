// 5.1: LLM 제공자 흉내. 답을 차례로 돌려주고 받은 요청을 기록한다.
import {
  LlmProviderError,
  type LlmProvider,
  type LlmUnavailableReason,
  type ProviderRequest,
} from '../../src/core/llm/provider';

export interface FakeProviderOptions {
  id?: LlmProvider['id'];
  kind?: LlmProvider['kind'];
  available?: boolean;
  reason?: LlmUnavailableReason;
  vision?: boolean;
  maxInputTokens?: number;
  /** 입력 토큰 수(기본: 글자 수) */
  tokens?: number;
  /** 차례로 돌려줄 답. 문자열이면 그 글, Error면 던진다. 다 쓰면 마지막 것을 되풀이한다 */
  replies?: (string | Error)[];
}

export interface FakeProvider extends LlmProvider {
  calls: ProviderRequest[];
}

export function fakeProvider(options: FakeProviderOptions = {}): FakeProvider {
  const replies = options.replies ?? ['{}'];
  const calls: ProviderRequest[] = [];
  return {
    id: options.id ?? (options.kind === 'external' ? 'openai' : 'chrome-builtin'),
    kind: options.kind ?? 'builtin',
    calls,
    async status() {
      return {
        available: options.available ?? true,
        ...(options.reason ? { reason: options.reason } : {}),
        capabilities: { vision: options.vision ?? false, maxInputTokens: options.maxInputTokens ?? 4000 },
      };
    },
    async countTokens(system, prompt) {
      return options.tokens ?? system.length + prompt.length;
    },
    async generate(request) {
      calls.push(request);
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? '{}';
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

export const unsupportedLanguage = () => new LlmProviderError('unsupported-language');
