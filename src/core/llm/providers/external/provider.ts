// 외부 LLM 제공자(PLAN.md 11.8, 5.9): OpenAI·Anthropic·Google·OpenAI 호환. SDK 없이 fetch로 부른다(결정, V18):
// 래퍼(LlmClient)가 이미 출력 검증과 형식 실패 재시도(외부 최대 3회, 과금 보호)를 하므로 SDK의 재시도를 겹치지 않고,
// 리다이렉트 차단·헤더 전용 키·오류를 이유 코드로 줄이는 규칙(11.7)을 한곳(http.ts)에서 지킨다.
// - 설정(local:llmConfig)의 활성 제공자 하나를 쓴다. 키는 보관소의 getKey(제공자, 실제 요청 주소)로만 받는다(출처 검사).
// - status()는 네트워크를 쓰지 않는다: 설정·모델 ID·잠금·키·호스트 권한만 본다(제공자 고르기가 자주 부른다).
// - ping(): 연결 시험(아주 짧은 답, 다시 부르지 않음, 5.10 화면).
// 요청 모양은 각 제공자 문서로 확인했다(Anthropic은 원문, OpenAI·Google은 일부 요약 — PLAN 5.9 결과·V17에 적었다).
import { originFor, PROVIDER_ORIGINS, type Vault, type VaultProvider } from '../../../vault/vault';
import { isModelId, type LlmConfig } from '../../llm-config';
import {
  LlmProviderError,
  type LlmCapabilities,
  type LlmProvider,
  type LlmProviderId,
  type ProviderRequest,
  type ProviderStatus,
} from '../../provider';
import { failure, normalizeJsonText, providerFetch, type FetchLike, type HttpRequest } from './http';
import { forAnthropic, forGoogle, forOpenAI } from './schema';

export const ANTHROPIC_VERSION = '2026-10-21';
const MAX_OUTPUT_TOKENS = 4096;
/** 입력 상한(토큰). 요즘 모델은 이보다 크다. 글자 수로 어림한다(한국어는 대략 한 글자 한 토큰) */
const MAX_INPUT_TOKENS = 100_000;
const CAPABILITIES: LlmCapabilities = { vision: false, maxInputTokens: MAX_INPUT_TOKENS };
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
  fetch?: FetchLike;
  /** 요청 하나의 제한(기본 60초, 시험에서 줄인다) */
  timeoutMs?: number;
}

interface Active {
  provider: VaultProvider;
  model: string;
  origin: string;
  baseUrl?: string;
}

/** 제공자마다의 요청 주소. 키는 넣지 않는다 */
export function endpointFor(active: Active): string {
  switch (active.provider) {
    case 'openai':
      return `${PROVIDER_ORIGINS.openai}/v1/chat/completions`;
    case 'anthropic':
      return `${PROVIDER_ORIGINS.anthropic}/v1/messages`;
    case 'google':
      return `${PROVIDER_ORIGINS.google}/v1beta/models/${encodeURIComponent(active.model.replace(/^models\//, ''))}:generateContent`;
    case 'openai_compatible': {
      const base = String(active.baseUrl ?? '');
      return new URL('chat/completions', base.endsWith('/') ? base : `${base}/`).href;
    }
  }
}

function chatBody(active: Active, request: ProviderRequest, format: unknown, maxKey: string) {
  return {
    model: active.model,
    messages: [
      { role: 'system', content: request.system },
      { role: 'user', content: request.prompt },
    ],
    response_format: format,
    [maxKey]: MAX_OUTPUT_TOKENS,
  };
}

const jsonSchemaFormat = (schema: Record<string, unknown>) => ({
  type: 'json_schema',
  json_schema: { name: 'result', schema: forOpenAI(schema), strict: false },
});

/** 제공자마다의 요청(주소·헤더·본문). 키는 헤더에만 */
export function buildRequest(
  active: Active,
  key: string,
  request: ProviderRequest,
  mode: 'schema' | 'json-object' = 'schema',
): HttpRequest {
  const url = endpointFor(active);
  switch (active.provider) {
    case 'openai':
      return {
        url,
        headers: { authorization: `Bearer ${key}` },
        body: chatBody(active, request, jsonSchemaFormat(request.jsonSchema), 'max_completion_tokens'),
      };
    case 'openai_compatible': {
      if (mode === 'schema')
        return {
          url,
          headers: { authorization: `Bearer ${key}` },
          body: chatBody(active, request, jsonSchemaFormat(request.jsonSchema), 'max_tokens'),
        };
      // 스키마 형식을 받지 않는 서버: JSON 객체 형식 + 스키마는 시스템 프롬프트에(영어)
      const system = `${request.system}\n\nReturn only one JSON object that matches this JSON Schema:\n${JSON.stringify(forOpenAI(request.jsonSchema))}`;
      return {
        url,
        headers: { authorization: `Bearer ${key}` },
        body: chatBody(active, { ...request, system }, { type: 'json_object' }, 'max_tokens'),
      };
    }
    case 'anthropic':
      return {
        url,
        headers: {
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_VERSION,
          // 브라우저(확장)에서 바로 부를 때의 헤더(V17: 5.10 손 테스트에서 확인)
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: {
          model: active.model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: request.system,
          messages: [{ role: 'user', content: request.prompt }],
          output_config: { format: { type: 'json_schema', schema: forAnthropic(request.jsonSchema) } },
        },
      };
    case 'google':
      return {
        url,
        headers: { 'x-goog-api-key': key },
        body: {
          systemInstruction: { parts: [{ text: request.system }] },
          contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: forGoogle(request.jsonSchema),
            maxOutputTokens: MAX_OUTPUT_TOKENS,
          },
        },
      };
  }
}

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});

/** 응답 → 모델의 글. 거부·차단이면 이유 오류 */
export function readText(provider: VaultProvider, json: unknown): string {
  const body = asObject(json);
  if (provider === 'anthropic') {
    if (body.stop_reason === 'refusal') throw new LlmProviderError('error');
    const blocks = Array.isArray(body.content) ? (body.content as Json[]) : [];
    return String(blocks.find((block) => block.type === 'text')?.text ?? '');
  }
  if (provider === 'google') {
    if (asObject(body.promptFeedback).blockReason) throw new LlmProviderError('error');
    const candidate = asObject((Array.isArray(body.candidates) ? body.candidates : [])[0]);
    const parts = Array.isArray(asObject(candidate.content).parts) ? (asObject(candidate.content).parts as Json[]) : [];
    return parts.map((part) => String(part.text ?? '')).join('');
  }
  const message = asObject(asObject((Array.isArray(body.choices) ? body.choices : [])[0]).message);
  if (typeof message.refusal === 'string' && message.refusal) throw new LlmProviderError('error');
  return String(message.content ?? '');
}

/** 호환 서버가 스키마 형식을 받지 않는다고 한 400인가(이때만 JSON 객체 형식으로 한 번 더) */
const SCHEMA_UNSUPPORTED = /response_format|json_schema|schema/i;

export function createExternalProvider(
  deps: ExternalDeps,
): LlmProvider & { ping(): Promise<{ ok: true } | { ok: false; reason: string }> } {
  const fetchImpl: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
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
      active: { provider, model, origin, ...(config.compatibleBaseUrl ? { baseUrl: config.compatibleBaseUrl } : {}) },
    };
  }

  async function keyFor(active: Active, url: string): Promise<string> {
    const result = await deps.vault.getKey(active.provider, url);
    if (!result.ok) throw new LlmProviderError(result.reason === 'locked' ? 'locked' : 'not-configured');
    return result.key;
  }

  async function call(request: ProviderRequest, signal?: AbortSignal): Promise<string> {
    const resolved = await resolveActive();
    if (!resolved.ok) throw new LlmProviderError(resolved.status.reason ?? 'not-configured');
    const { active } = resolved;
    const url = endpointFor(active);
    const key = await keyFor(active, url);
    let response = await providerFetch(fetchImpl, buildRequest(active, key, request), signal, deps.timeoutMs);
    if (
      !response.ok &&
      active.provider === 'openai_compatible' &&
      response.status === 400 &&
      SCHEMA_UNSUPPORTED.test(response.body)
    ) {
      response = await providerFetch(
        fetchImpl,
        buildRequest(active, key, request, 'json-object'),
        signal,
        deps.timeoutMs,
      );
    }
    if (!response.ok) throw failure(response.status, response.body);
    return normalizeJsonText(readText(active.provider, response.json));
  }

  return {
    get id() {
      return lastId;
    },
    kind: 'external',
    async status() {
      const resolved = await resolveActive();
      return resolved.ok ? { available: true, capabilities: CAPABILITIES } : resolved.status;
    },
    async countTokens(system, prompt) {
      return Math.ceil((system.length + prompt.length) / 2);
    },
    generate: call,
    async ping() {
      try {
        const text = await call({
          system: 'Reply with the JSON object {"ok": true}.',
          prompt: 'ping',
          jsonSchema: {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
            additionalProperties: false,
          },
        });
        return (JSON.parse(text) as { ok?: unknown }).ok === true
          ? { ok: true }
          : { ok: false, reason: 'invalid-output' };
      } catch (error) {
        return { ok: false, reason: error instanceof LlmProviderError ? error.reason : 'error' };
      }
    },
  };
}
