// LLM 제공자의 내부 계약(PLAN.md 11.3, 5.1). 쓰는 쪽은 이것을 보지 않고 LlmClient(client.ts)만 본다.
// 내장 모델 제공자는 서비스 워커에서 돌지 않으면 offscreen 문서로 옮길 수 있어야 하므로(V15), 제공자가 받고 돌려주는 값은
// 모두 메시지로 보낼 수 있는 모양이다: zod 스키마 대신 JSON 스키마를 받고, 검증하지 않은 글을 돌려준다(검증은 client가 한다).

/** 제공자 이름. 쓰는 쪽은 이것으로 분기하지 않고 capabilities만 본다 */
export type LlmProviderId = 'chrome-builtin' | 'openai' | 'anthropic' | 'google' | 'openai_compatible';

/** 쓸 수 없는 이유(상태). 화면이 이유마다 안내를 보인다(5.10) */
export type LlmUnavailableReason =
  | 'no-vision'
  | 'unsupported'
  | 'unsupported-language'
  | 'needs-download'
  | 'downloading'
  | 'locked'
  | 'not-configured'
  | 'error'
  // 5.9 외부 제공자: 호스트 권한이 없다·키가 거부됐다·요청 한도·시간 초과
  | 'no-permission'
  | 'empty-response'
  | 'connection-failed'
  | 'auth-failed'
  | 'rate-limited'
  | 'timeout';

export interface LlmCapabilities {
  vision: boolean;
  maxInputTokens: number;
}

export interface ProviderStatus {
  available: boolean;
  reason?: LlmUnavailableReason;
  capabilities: LlmCapabilities;
}

/** 이미지 입력(capabilities.vision일 때만). 메시지로 넘길 수 있게 base64로 둔다 */
export interface LlmImage {
  mediaType: string;
  base64: string;
}

export interface ProviderRequest {
  system: string;
  prompt: string;
  /** 출력 제약(zod 스키마를 z.toJSONSchema로 바꾼 것) */
  jsonSchema: Record<string, unknown>;
  images?: LlmImage[];
  /** 작업 이름(6.6b 사용 기록에 남긴다. 글은 남기지 않는다) */
  task?: string;
}

export interface LlmProvider {
  id: LlmProviderId;
  /** 내장(기기 안)인지 외부(전송·과금)인지. 제공자 선택 규칙이 본다(11.3) */
  kind: 'builtin' | 'external';
  status(): Promise<ProviderStatus>;
  /** 시스템·사용자 프롬프트의 입력 토큰 수 */
  countTokens(system: string, prompt: string): Promise<number>;
  /** 모델의 답(JSON 글). 쓸 수 없는 상태면 LlmProviderError를 던진다 */
  generate(request: ProviderRequest, signal?: AbortSignal): Promise<string>;
}

/**
 * 제공자 오류의 이유: 상태 이유 + 입력 초과(모델이 실제로 넘쳤다고 알린 경우, 5.2) + 사용 한도(6.6b, 외부 제공자가 보내기 전에 막음).
 * quota는 상태(status)의 이유가 아니다: 상태로 알리면 제공자 고르기가 내장 모델로 조용히 넘어간다(11.10, 저절로 넘기지 않는다).
 */
export type LlmProviderErrorReason = LlmUnavailableReason | 'too-long' | 'quota';

/** 제공자가 이유를 붙여 던지는 오류. 내장 모델의 한국어 입력 거부(11.4.1)는 reason 'unsupported-language'다 */
export class LlmProviderError extends Error {
  readonly reason: LlmProviderErrorReason;
  constructor(reason: LlmProviderErrorReason, message?: string) {
    super(message ?? reason);
    this.name = 'LlmProviderError';
    this.reason = reason;
  }
}
