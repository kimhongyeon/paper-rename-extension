// LLM 래퍼(PLAN.md 11.3, 5.1). 쓰는 쪽(작업 정의, 5.4~)은 이 인터페이스만 본다. 백그라운드 쪽 코드만 쓴다
// (zod 스키마는 메시지로 보낼 수 없다. 팝업·옵션은 작업 이름과 입력을 llm-run 메시지로 보낸다).
// 래퍼가 하는 일: 제공자 고르기, 입력 한도 확인, 시스템 프롬프트에 주입 방지 줄 붙이기, 출력 zod 검증, 형식 실패 재시도.
import { z } from 'zod';
import { guardSystem } from './prompt';
import {
  LlmProviderError,
  type LlmCapabilities,
  type LlmImage,
  type LlmProvider,
  type LlmProviderId,
  type LlmUnavailableReason,
  type ProviderStatus,
} from './provider';

export type { LlmCapabilities, LlmImage, LlmProviderId, LlmUnavailableReason } from './provider';

export interface LlmStatus {
  available: boolean;
  /** 5.11: 외부 모델을 쓸 수 있는가("외부 모델로 다시 시도"를 보일지) */
  externalAvailable: boolean;
  externalLocked?: boolean;
  preferExternal?: boolean;
  provider: LlmProviderId | null;
  reason?: LlmUnavailableReason;
  capabilities: LlmCapabilities;
}

/** 실패 이유(닫힌 목록). 상태의 이유에 더해 실행에서만 나는 것들. 화면은 이유마다 안내를 정한다(5.10) */
export type LlmFailureReason = LlmUnavailableReason | 'invalid-output' | 'too-long' | 'aborted' | 'quota';

export interface LlmRequest<T> {
  /** 'extract-bib' 등. 기록·평가용 */
  task: string;
  /** 사용자가 누른 실행인지 자동 실행인지. 제공자 고르기에 쓴다 */
  trigger: 'user' | 'auto';
  schema: z.ZodType<T>;
  builtinConstraint?: z.ZodType<T>;
  system: string;
  prompt: string;
  /** capabilities.vision이 참일 때만. 아니면 no-vision으로 실패한다(버리지 않는다) */
  images?: LlmImage[];
  /** "외부 모델로 다시 시도" */
  prefer?: 'default' | 'external' | 'builtin';
  /** 서지 원문과 대조한 뒤 쓸 수 없는 내장 모델 응답만 같은 호출 한도에서 다시 시도한다. */
  retryBuiltinIf?: (value: T) => boolean;
  /** 자동 실행의 재시도도 시간당 호출 상한에 포함한다. */
  takeRetrySlot?: () => Promise<boolean>;
  signal?: AbortSignal;
}

export type LlmResult<T> = { ok: true; value: T; provider: LlmProviderId } | { ok: false; reason: LlmFailureReason };

export interface LlmClient {
  status(): Promise<LlmStatus>;
  generateObject<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;
}

/**
 * 재시도(11.3 "내장 1회, 외부는 재시도 상한 2"를 이렇게 읽었다): 형식 실패 또는 내장 서지 추출에서 원문 대조를 통과하지 못했을 때
 * 다시 부른다. 내장은 한 번 더(최대 2회 호출), 외부는 두 번 더(최대 3회 호출, 사용자 과금 보호).
 * 제공자 오류·중단·입력 초과는 다시 부르지 않는다.
 */
export const MAX_CALLS: Readonly<Record<LlmProvider['kind'], number>> = { builtin: 2, external: 3 };

const NO_CAPABILITIES: LlmCapabilities = { vision: false, maxInputTokens: 0 };

interface Candidate {
  provider: LlmProvider;
  status: ProviderStatus;
}

/** 고른 제공자: 먼저 쓸 것과, 내장이 unsupported-language를 낼 때 넘길 외부 */
export type ProviderChoice =
  { ok: true; primary: Candidate; onUnsupportedLanguage?: Candidate } | { ok: false; reason: LlmUnavailableReason };

/**
 * 제공자 고르기(11.3). 순수 함수라 표로 시험한다.
 * - 사용자가 누른 실행도 내장 우선. 내장을 쓸 수 없고 외부 연결이 준비된 경우에만 외부로 넘긴다.
 * - 자동 실행: 내장. "외부 모델 자동 보강"(autoExternal)을 켰을 때만 외부를 쓸 수 있다.
 * - prefer 'external': 외부만. 없으면 not-configured, 잠겨 있으면 그 이유.
 * - 내장이 unsupported-language를 내면 외부를 쓸 수 있을 때 외부로(자동 실행은 위 규칙대로).
 */
export function chooseProvider(
  request: Pick<LlmRequest<unknown>, 'trigger' | 'prefer' | 'images'>,
  builtin: Candidate | undefined,
  external: Candidate | undefined,
  autoExternal: boolean,
  preferExternal = false,
): ProviderChoice {
  const externalAllowed = request.trigger === 'user' || autoExternal;
  const externalReady = external && external.status.available ? external : undefined;
  const builtinReady = builtin && builtin.status.available ? builtin : undefined;
  if (request.prefer === 'builtin') {
    return builtinReady
      ? { ok: true, primary: builtinReady }
      : { ok: false, reason: builtin?.status.reason ?? 'unsupported' };
  }
  if (request.prefer === 'external') {
    if (!external) return { ok: false, reason: 'not-configured' };
    if (!externalReady) return { ok: false, reason: external.status.reason ?? 'not-configured' };
    if (!externalAllowed) return { ok: false, reason: 'not-configured' };
    return { ok: true, primary: externalReady };
  }
  if (request.images?.length) {
    const localVision = builtinReady?.status.capabilities.vision;
    const remoteVision = externalAllowed && externalReady?.status.capabilities.vision;
    if (localVision && !(preferExternal && remoteVision)) return { ok: true, primary: builtinReady };
    if (remoteVision) return { ok: true, primary: externalReady };
    if (externalAllowed && external && !external.status.available && external.status.reason !== 'not-configured')
      return { ok: false, reason: external.status.reason ?? 'unsupported' };
    return { ok: false, reason: 'no-vision' };
  }
  // 외부 우선은 자동 전송 동의를 대신하지 않는다. 명시적인 외부 재시도와 달리 잠기면 내장을 쓴다.
  if (preferExternal && externalAllowed && externalReady) return { ok: true, primary: externalReady };
  if (builtinReady) {
    const fallback = externalAllowed ? externalReady : undefined;
    return fallback
      ? { ok: true, primary: builtinReady, onUnsupportedLanguage: fallback }
      : { ok: true, primary: builtinReady };
  }
  if (externalAllowed && externalReady) return { ok: true, primary: externalReady };
  if (externalAllowed && (external?.status.reason === 'locked' || external?.status.reason === 'no-permission'))
    return { ok: false, reason: external.status.reason };
  return { ok: false, reason: builtin?.status.reason ?? (builtin ? 'unsupported' : 'not-configured') };
}

export interface LlmClientOptions {
  /** 내장 제공자와 외부 제공자(각각 0~1개). 없으면 그 쪽은 없는 것으로 본다 */
  providers: { builtin?: LlmProvider; external?: LlmProvider };
  /** "외부 모델 자동 보강"(설정, 기본 꺼짐. 5.10에서 저장한다) */
  autoExternal?: () => boolean | Promise<boolean>;
  preferExternal?: () => boolean | Promise<boolean>;
}

async function statusOf(provider: LlmProvider | undefined): Promise<Candidate | undefined> {
  if (!provider) return undefined;
  try {
    return { provider, status: await provider.status() };
  } catch {
    return { provider, status: { available: false, reason: 'error', capabilities: NO_CAPABILITIES } };
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  return Boolean(signal?.aborted) || (error instanceof Error && error.name === 'AbortError');
}

export function createLlmClient(options: LlmClientOptions): LlmClient {
  const autoExternal = options.autoExternal ?? (() => false);

  async function candidates() {
    const [builtin, external] = await Promise.all([
      statusOf(options.providers.builtin),
      statusOf(options.providers.external),
    ]);
    return { builtin, external };
  }

  /** 한 제공자로 실행한다. unsupported-language는 부르는 쪽이 외부로 넘길 수 있게 그대로 돌려준다 */
  async function runWith<T>(candidate: Candidate, req: LlmRequest<T>): Promise<LlmResult<T>> {
    const { provider, status } = candidate;
    if (req.images?.length && !status.capabilities.vision) return { ok: false, reason: 'no-vision' };
    const system = guardSystem(req.system);
    try {
      const tokens = await provider.countTokens(system, req.prompt);
      if (tokens > status.capabilities.maxInputTokens) return { ok: false, reason: 'too-long' };
    } catch (error) {
      if (isAbort(error, req.signal)) return { ok: false, reason: 'aborted' };
      return { ok: false, reason: error instanceof LlmProviderError ? error.reason : 'error' };
    }
    const constraint = provider.kind === 'builtin' ? req.builtinConstraint : undefined;
    const jsonSchema = z.toJSONSchema(constraint ?? req.schema) as Record<string, unknown>;
    for (let call = 0; call < MAX_CALLS[provider.kind]; call++) {
      if (req.signal?.aborted) return { ok: false, reason: 'aborted' };
      let text: string;
      try {
        if (call > 0 && req.takeRetrySlot && !(await req.takeRetrySlot())) return { ok: false, reason: 'quota' };
        if (req.signal?.aborted) return { ok: false, reason: 'aborted' };
        text = await provider.generate(
          { system, prompt: req.prompt, jsonSchema, images: req.images, task: req.task },
          req.signal,
        );
      } catch (error) {
        if (isAbort(error, req.signal)) return { ok: false, reason: 'aborted' };
        return { ok: false, reason: error instanceof LlmProviderError ? error.reason : 'error' };
      }
      const parsed = req.schema.safeParse(parseJson(text));
      if (!parsed.success) continue;
      if (provider.kind === 'builtin' && call + 1 < MAX_CALLS.builtin && req.retryBuiltinIf?.(parsed.data)) continue;
      return { ok: true, value: parsed.data, provider: provider.id };
    }
    return { ok: false, reason: 'invalid-output' };
  }

  return {
    async status() {
      const { builtin, external } = await candidates();
      const preferExternal = await options.preferExternal?.();
      const locked =
        external?.status.reason === 'locked' ? { externalLocked: true, preferExternal: Boolean(preferExternal) } : {};
      const choice = chooseProvider({ trigger: 'user' }, builtin, external, false, preferExternal);
      const externalAvailable = Boolean(external?.status.available);
      if (!choice.ok)
        return {
          available: false,
          externalAvailable,
          ...locked,
          provider: null,
          reason: choice.reason,
          capabilities: NO_CAPABILITIES,
        };
      return {
        available: true,
        externalAvailable,
        ...locked,
        provider: choice.primary.provider.id,
        capabilities: choice.primary.status.capabilities,
      };
    },

    async generateObject<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
      if (req.signal?.aborted) return { ok: false, reason: 'aborted' };
      const { builtin, external } = await candidates();
      const allowExternal = await autoExternal();
      const choice = chooseProvider(req, builtin, external, allowExternal, await options.preferExternal?.());
      if (!choice.ok) return { ok: false, reason: choice.reason };
      const result = await runWith(choice.primary, req);
      if (!result.ok && result.reason === 'unsupported-language' && choice.onUnsupportedLanguage) {
        return runWith(choice.onUnsupportedLanguage, req);
      }
      if (
        !result.ok &&
        result.reason === 'unsupported-language' &&
        req.prefer !== 'builtin' &&
        (req.trigger === 'user' || allowExternal) &&
        (external?.status.reason === 'locked' || external?.status.reason === 'no-permission')
      )
        return { ok: false, reason: external.status.reason };
      return result;
    },
  };
}
