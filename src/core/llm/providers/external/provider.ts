// 외부 LLM 제공자(PLAN.md 11.8, 5.9): OpenAI·Anthropic·Google·OpenAI 호환. AI SDK를 그대로 쓴다(사용자 결정, V18):
// 요청 모양·구조화 출력·응답 해석은 SDK가 맡는다(API가 바뀌면 SDK를 올린다). 제공자 만들기는 heripo-web의 factory와 같다.
// 우리 쪽은 꼭 필요한 것만: 키는 보관소에서(출처 검사), SDK에 넣는 fetch로 리다이렉트 차단·출처 고정·시간 제한(http.ts),
// SDK 재시도 0(래퍼 LlmClient가 형식 실패만 최대 3회 다시 부른다, 과금 보호), 오류는 이유 코드로만.
// - 설정(local:llmConfig)의 활성 제공자 하나를 쓴다.
// - status()는 네트워크를 쓰지 않는다: 설정·모델 ID·잠금·키·호스트 권한만 본다(제공자 고르기가 자주 부른다).
// - ping(): 연결 시험(아주 짧은 답, 다시 부르지 않음, 5.10 화면).
// - 6.6b 사용 한도(11.10): 보내기 직전에 관문에서 확인·예약하고(막히면 quota, 기록을 못 적으면 부르지 않음), 끝나면 SDK 사용량으로
//   정산한다. 모든 외부 호출(기능·다시 시도·서지·OCR·분류·연결 시험)이 이 함수를 지난다.
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
  APICallError,
  generateText,
  jsonSchema,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  type LanguageModel,
} from 'ai';
import { originFor, type Vault, type VaultProvider } from '../../../vault/vault';
import type { UsageGate } from '../../usage/ledger';
import { estimateCall, splitUsage, type SdkUsage } from '../../usage/limits';
import { isModelId, type LlmConfig } from '../../llm-config';
import {
  LlmProviderError,
  type LlmCapabilities,
  type LlmProvider,
  type LlmProviderId,
  type ProviderRequest,
  type ProviderStatus,
} from '../../provider';
import { dropNulls, OriginMismatchError, reasonForStatus, secureFetch, type FetchLike } from './http';

const MAX_OUTPUT_TOKENS = 4096;
/** 입력 상한(토큰). 요즘 모델은 이보다 크다. 글자 수로 어림한다(한국어는 대략 한 글자 한 토큰) */
const MAX_INPUT_TOKENS = 100_000;
const CAPABILITIES: LlmCapabilities = { vision: false, maxInputTokens: MAX_INPUT_TOKENS };
/**
 * 6.4: 이미지 입력(스캔본 첫 쪽 OCR). OpenAI·Anthropic·Google은 SDK가 이미지 조각을 각 API 모양으로 바꾼다.
 * OpenAI 호환 서버는 모델이 이미지를 받는지 알 수 없어 받지 않는 것으로 둔다(보내면 서버 오류가 난다).
 */
export const VISION: Readonly<Record<VaultProvider, boolean>> = {
  openai: true,
  anthropic: true,
  google: true,
  openai_compatible: false,
};
const capabilitiesFor = (provider: VaultProvider): LlmCapabilities => ({ ...CAPABILITIES, vision: VISION[provider] });
const UNAVAILABLE = (reason: ProviderStatus['reason']): ProviderStatus => ({
  available: false,
  reason,
  capabilities: CAPABILITIES,
});

export interface ExternalDeps {
  vault: Pick<Vault, 'status' | 'getKey'>;
  config: () => Promise<LlmConfig>;
  /** 이 출처에 호스트 권한이 있는가(permissions.contains) */
  hasPermission: (origin: string) => Promise<boolean>;
  /** SDK가 쓸 fetch(시험에서 바꾼다). secureFetch가 감싼다 */
  fetch?: FetchLike;
  /** 요청 하나의 제한(기본 60초, 시험에서 줄인다) */
  timeoutMs?: number;
  /** 6.6b 사용 한도 관문(빠뜨리지 않게 꼭 받는다. 시험은 제한 없는 가짜를 넘긴다) */
  usage: Pick<UsageGate, 'reserve' | 'settle'>;
}

interface Active {
  provider: VaultProvider;
  model: string;
  origin: string;
  baseUrl?: string;
  disableReasoning?: boolean;
}

/** 키와 fetch를 넣어 SDK 모델을 만든다(heripo-web factory와 같은 모양, 호환 서버의 인스턴스 이름은 중립 'byok') */
export function modelFor(active: Active, apiKey: string, fetch: FetchLike): LanguageModel {
  switch (active.provider) {
    case 'openai':
      return createOpenAI({ apiKey, fetch })(active.model);
    case 'anthropic':
      // 브라우저(확장)에서 바로 부를 때의 헤더(V17: 5.10 손 테스트에서 확인)
      return createAnthropic({ apiKey, fetch, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(
        active.model,
      );
    case 'google':
      return createGoogleGenerativeAI({ apiKey, fetch })(active.model.replace(/^models\//, ''));
    case 'openai_compatible':
      return createOpenAICompatible({
        name: 'byok',
        baseURL: String(active.baseUrl ?? ''),
        apiKey,
        fetch,
        supportsStructuredOutputs: true,
        // LM Studio 등에서 JSON이 추론 필드에만 담기면 최종 답변이 비게 된다.
        transformRequestBody: (body) =>
          active.disableReasoning && body.response_format?.type === 'json_schema' && body.reasoning_effort === undefined
            ? { ...body, reasoning_effort: 'none' }
            : body,
      })(active.model);
  }
}

// OpenAI strict 모드에서는 객체의 모든 키가 필수다. 현재 작업의 선택 칸은 최상위
// 서지 필드뿐이다. 원래 제약(자료 유형 enum 등)은 유지하고 없는 값은 null로 받는다.
// 응답의 null은 dropNulls가 제거한 뒤 원래 Zod 스키마로 검사한다.
function openAiOutputSchema(schema: Record<string, unknown>) {
  if (schema.type !== 'object' || !schema.properties || typeof schema.properties !== 'object') return schema;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([name, field]) => [
      name,
      required.has(name) ? field : { anyOf: [field, { type: 'null' }] },
    ]),
  );
  return { ...schema, properties, required: Object.keys(properties) };
}

/** SDK 오류 → 이유(문구·주소·응답 본문은 위로 올리지 않는다) */
function reasonOf(error: unknown, signal?: AbortSignal): LlmProviderError {
  if (error instanceof LlmProviderError) return error;
  if (signal?.aborted) return new LlmProviderError('error', 'aborted');
  if (APICallError.isInstance(error))
    return new LlmProviderError(reasonForStatus(error.statusCode, error.responseBody ?? ''));
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError') return new LlmProviderError('timeout');
  if (error instanceof Error && error.cause instanceof Error && error.cause.name === 'TimeoutError')
    return new LlmProviderError('timeout');
  if (error instanceof OriginMismatchError) return new LlmProviderError('error');
  return new LlmProviderError('error');
}

export function createExternalProvider(
  deps: ExternalDeps,
): LlmProvider & { ping(): Promise<{ ok: true } | { ok: false; reason: string }> } {
  let lastId: LlmProviderId = 'openai';

  async function resolveActive(): Promise<{ ok: true; active: Active } | { ok: false; status: ProviderStatus }> {
    const config = await deps.config();
    const provider = config.activeExternal;
    if (!provider) return { ok: false, status: UNAVAILABLE('not-configured') };
    lastId = provider;
    const model = config.models[provider];
    if (!isModelId(model)) return { ok: false, status: UNAVAILABLE('not-configured') };
    const origin = originFor(provider, config.compatibleBaseUrl);
    if (!origin) return { ok: false, status: UNAVAILABLE('not-configured') };
    const vault = await deps.vault.status();
    const item = vault.items[provider];
    if (!vault.exists || !item) return { ok: false, status: UNAVAILABLE('not-configured') };
    // 호환 서버 주소를 바꾸면 그 키는 쓰지 않는다(키는 저장할 때의 출처에 묶여 있다)
    if (item.origin !== origin) return { ok: false, status: UNAVAILABLE('not-configured') };
    if (!vault.unlocked) return { ok: false, status: UNAVAILABLE('locked') };
    if (!(await deps.hasPermission(origin))) return { ok: false, status: UNAVAILABLE('no-permission') };
    return {
      ok: true,
      active: {
        provider,
        model,
        origin,
        disableReasoning: config.compatibleDisableReasoning,
        ...(config.compatibleBaseUrl ? { baseUrl: config.compatibleBaseUrl } : {}),
      },
    };
  }

  async function call(
    request: Pick<ProviderRequest, 'system' | 'prompt' | 'jsonSchema' | 'images' | 'task'>,
    signal?: AbortSignal,
  ): Promise<string> {
    const resolved = await resolveActive();
    if (!resolved.ok) throw new LlmProviderError(resolved.status.reason ?? 'not-configured');
    const { active } = resolved;
    const key = await deps.vault.getKey(active.provider, `${active.origin}/`);
    if (!key.ok) throw new LlmProviderError(key.reason === 'locked' ? 'locked' : 'not-configured');
    const images = request.images ?? [];
    // 이미지를 받지 않는 제공자에 이미지를 보내지 않는다(래퍼가 먼저 no-vision으로 막는다. 여기는 한 번 더)
    if (images.length && !VISION[active.provider]) throw new LlmProviderError('error', 'no-vision');
    const model = modelFor(active, key.key, secureFetch(active.origin, deps.fetch, deps.timeoutMs));
    // 이미 멈췄으면 예약하지 않는다
    if (signal?.aborted) throw new LlmProviderError('error', 'aborted');
    const reserved = await deps.usage.reserve({
      provider: active.provider,
      model: active.model,
      task: request.task ?? 'unknown',
      amount: estimateCall(request.system, request.prompt, images.length),
    });
    if (!reserved.ok) throw new LlmProviderError('block' in reserved ? 'quota' : 'error');
    const { reservation } = reserved;
    try {
      const result = await generateText({
        model,
        system: request.system,
        // 이미지가 있으면 사용자 메시지 하나에 글과 이미지 조각을 같이 넣는다(SDK가 제공자마다 모양을 바꾼다)
        ...(images.length
          ? {
              messages: [
                {
                  role: 'user' as const,
                  content: [
                    { type: 'text' as const, text: request.prompt },
                    // ai 7: 이미지 조각(type 'image')은 낡은 모양이라 파일 조각에 이미지 형식(mediaType)을 단다
                    ...images.map((image) => ({
                      type: 'file' as const,
                      data: image.base64,
                      mediaType: image.mediaType,
                    })),
                  ],
                },
              ],
            }
          : { prompt: request.prompt }),
        output: Output.object({
          schema: jsonSchema(
            active.provider === 'openai' ? openAiOutputSchema(request.jsonSchema) : request.jsonSchema,
          ),
        }),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        maxRetries: 0,
        ...(signal ? { abortSignal: signal } : {}),
      });
      let text: string;
      try {
        text = JSON.stringify(dropNulls(result.output));
      } catch (error) {
        // SDK는 JSON null을 출력 없음으로 보고 getter에서 예외를 던진다.
        // 원문을 넘겨 상위 형식 검사에서 처리하고 실제 사용량은 한 번만 정산한다.
        if (!NoOutputGeneratedError.isInstance(error)) throw error;
        text = result.text;
      }
      await deps.usage.settle(reservation, splitUsage(result.usage as SdkUsage), true);
      return text;
    } catch (error) {
      // 모델이 글은 냈지만 스키마에 맞지 않으면 그 글을 넘긴다(래퍼가 형식 실패로 보고 다시 부른다)
      if (NoObjectGeneratedError.isInstance(error)) {
        await deps.usage.settle(reservation, splitUsage(error.usage as SdkUsage | undefined), true);
        if (active.provider === 'openai_compatible' && !error.text?.trim())
          throw new LlmProviderError('empty-response');
        return error.text ?? '';
      }
      // 실패·시간 초과·중단: 사용량을 모른다(예상 입력을 남기고 호출 수에 센다)
      await deps.usage.settle(reservation, null, false);
      throw reasonOf(error, signal);
    }
  }

  return {
    get id() {
      return lastId;
    },
    kind: 'external',
    async status() {
      const resolved = await resolveActive();
      return resolved.ok
        ? { available: true, capabilities: capabilitiesFor(resolved.active.provider) }
        : resolved.status;
    },
    async countTokens(system, prompt) {
      return Math.ceil((system.length + prompt.length) / 2);
    },
    generate: (request, signal) => call(request, signal),
    async ping() {
      try {
        const text = await call({
          task: 'ping',
          system: 'Reply with the JSON object {"ok": true}.',
          prompt: 'ping',
          jsonSchema: {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
            additionalProperties: false,
          },
        });
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          return { ok: false, reason: 'invalid-output' };
        }
        return (parsed as { ok?: unknown } | null)?.ok === true
          ? { ok: true }
          : { ok: false, reason: 'invalid-output' };
      } catch (error) {
        return { ok: false, reason: error instanceof LlmProviderError ? error.reason : 'error' };
      }
    },
  };
}
