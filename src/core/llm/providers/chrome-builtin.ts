// 크롬 내장 모델(Prompt API) 제공자(PLAN.md 11.4, 5.2). 전역 LanguageModel을 쓴다(확장은 크롬 138부터, 권한 없음).
// 5.2 실험: LanguageModel은 확장 서비스 워커와 offscreen 문서 모두에 있고(Chrome for Testing 148), 실제 모델로 서비스 워커에서
// 생성·구조화 출력이 된다(Chrome 158, M1 Pro: contextWindow 9216, 첫 호출 약 30초·이후 약 4초) → 서비스 워커에서 바로 쓴다.
// 주의(같은 실험): 문서 안의 "지시를 무시하라"에 모델이 따랐다. 출력은 늘 불신하고 작업이 입력과 대조한다(PLAN.md 11.2).
// 세션은 작업마다 새로 만들고 끝나면 해제한다. 모델 내려받기는 사용자 동작이 필요해 여기서 시작하지 않는다
// (needs-download면 실행하지 않고 그 이유를 돌려준다. 내려받기는 확장 화면의 버튼이 한다: ui/llm/BuiltinModelSection).

import { BUILTIN_KOREAN_ENABLED } from '../config';
import { isKoreanText } from '../language';
import {
  LlmProviderError,
  type LlmImage,
  type LlmProvider,
  type ProviderRequest,
  type ProviderStatus,
} from '../provider';

/** Prompt API 중 쓰는 부분(2026-10 문서). 타입 정의가 표준 lib에 없어 적어 둔다 */
export interface LanguageModelSession {
  readonly contextWindow?: number;
  /** 세션이 이미 쓴 토큰(시스템 프롬프트 포함) */
  readonly contextUsage?: number;
  measureContextUsage?(input: string | PromptMessage[], options?: object): Promise<number>;
  prompt(
    input: string | PromptMessage[],
    options?: { responseConstraint?: object; signal?: AbortSignal },
  ): Promise<string>;
  destroy(): void;
}
export interface PromptMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | { type: 'text' | 'image'; value: unknown }[];
}
export type LanguageModelAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';
export interface LanguageModelApi {
  availability(options?: object): Promise<LanguageModelAvailability>;
  create(options?: object): Promise<LanguageModelSession>;
}

/**
 * 창 크기를 읽지 못했을 때의 입력 한도. 모델을 쓸 수 있으면 status()가 짧은 세션을 한 번 만들어 실제 contextWindow를 읽어 둔다.
 * 5.2 실험에서 실제 값은 9216이었다(Chrome 158).
 */
export const DEFAULT_CONTEXT_WINDOW = 4096;

const AVAILABILITY_REASON: Record<Exclude<LanguageModelAvailability, 'available'>, ProviderStatus['reason']> = {
  unavailable: 'unsupported',
  downloadable: 'needs-download',
  downloading: 'downloading',
};

export function globalLanguageModel(): LanguageModelApi | undefined {
  return (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;
}

export const imageInputs = { expectedInputs: [{ type: 'text' }, { type: 'image' }] };

function imageBlob(image: LlmImage): Blob {
  const bytes = Uint8Array.from(atob(image.base64), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: image.mediaType });
}

/** 모델이 낸 오류 → 제공자 오류. NotSupportedError(지원하지 않는 입력·출력 언어)는 unsupported-language(11.4.1) */
function providerError(error: unknown): unknown {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'NotSupportedError') return new LlmProviderError('unsupported-language');
  if (name === 'QuotaExceededError') return new LlmProviderError('too-long');
  return error;
}

export function createChromeBuiltinProvider(
  api: () => LanguageModelApi | undefined = globalLanguageModel,
): LlmProvider {
  let contextWindow: number | undefined;

  /**
   * 세션 옵션. 언어는 선언하지 않는다: 5.2 실험에서 languages: ['ko']를 선언하면 availability가 'unavailable'이었다
   * (11.4.1: 거부되면 언어를 선언하지 않고 보낸다). topK·temperature는 둘 다 주거나 둘 다 빼야 한다(확장 규칙) → 뺀다.
   */
  const sessionOptions = (system: string, images: boolean) => ({
    initialPrompts: [{ role: 'system', content: system }],
    ...(images ? imageInputs : {}),
  });

  async function availability(images = false): Promise<LanguageModelAvailability> {
    const model = api();
    if (!model) return 'unavailable';
    return model.availability(images ? imageInputs : {});
  }

  /**
   * 5.2b(11.4.1): 한국어 처리를 끈 동안에는 한국어 입력으로 모델을 부르지 않는다(세션도 만들지 않는다). 영어 등은 그대로.
   * 켠 동안에는 그대로 보내고, 모델이 거부하면(NotSupportedError) unsupported-language다(providerError).
   */
  function refuseKoreanIfDisabled(prompt: string) {
    if (!BUILTIN_KOREAN_ENABLED && isKoreanText(prompt)) throw new LlmProviderError('unsupported-language');
  }

  async function withSession<T>(system: string, images: boolean, run: (session: LanguageModelSession) => Promise<T>) {
    const model = api();
    if (!model) throw new LlmProviderError('unsupported');
    const state = await availability(images);
    if (state !== 'available') throw new LlmProviderError(AVAILABILITY_REASON[state] ?? 'error');
    let session: LanguageModelSession;
    try {
      session = await model.create(sessionOptions(system, images));
    } catch (error) {
      throw providerError(error);
    }
    if (typeof session.contextWindow === 'number' && session.contextWindow > 0) contextWindow = session.contextWindow;
    try {
      return await run(session);
    } catch (error) {
      throw providerError(error);
    } finally {
      session.destroy();
    }
  }

  return {
    id: 'chrome-builtin',
    kind: 'builtin',

    async status() {
      const state = await availability();
      if (state === 'available' && contextWindow === undefined) {
        // 입력 한도를 쓰는 쪽이 미리 알도록(11.3: 호출자가 줄여서 보낸다) 실제 창 크기를 한 번 읽어 둔다.
        await withSession('', false, async () => undefined).catch(() => undefined);
      }
      const vision = state === 'available' && (await availability(true).catch(() => 'unavailable')) === 'available';
      const capabilities = { vision, maxInputTokens: contextWindow ?? DEFAULT_CONTEXT_WINDOW };
      if (state === 'available') return { available: true, capabilities };
      return { available: false, reason: AVAILABILITY_REASON[state], capabilities };
    },

    async countTokens(system, prompt) {
      refuseKoreanIfDisabled(prompt);
      // 세션에 이미 든 시스템 프롬프트(contextUsage) + 사용자 프롬프트. 재는 함수가 없으면 글자 수로 어림한다.
      return withSession(system, false, async (session) =>
        session.measureContextUsage
          ? (session.contextUsage ?? 0) + (await session.measureContextUsage(prompt))
          : Math.ceil((system.length + prompt.length) / 2),
      );
    },

    async generate(request: ProviderRequest, signal?: AbortSignal) {
      refuseKoreanIfDisabled(request.prompt);
      const images = Boolean(request.images?.length);
      return withSession(request.system, images, (session) => {
        const input: string | PromptMessage[] = images
          ? [
              {
                role: 'user',
                content: [
                  { type: 'text', value: request.prompt },
                  ...(request.images ?? []).map((image) => ({ type: 'image' as const, value: imageBlob(image) })),
                ],
              },
            ]
          : request.prompt;
        return session.prompt(input, { responseConstraint: request.jsonSchema, ...(signal ? { signal } : {}) });
      });
    },
  };
}
