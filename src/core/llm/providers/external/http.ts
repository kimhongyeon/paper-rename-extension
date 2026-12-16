// AI SDK 제공자에 넣는 fetch와 오류 → 이유 코드(PLAN.md 11.7·11.8, 5.9). 요청 모양·응답 해석은 SDK가 한다.
// - redirect: 'error': 브라우저는 다른 출처로 리다이렉트될 때 Authorization만 지우고 x-api-key·x-goog-api-key 같은 헤더는
//   그대로 보낸다. 리다이렉트를 막아 키가 다른 곳으로 가지 않게 한다. 쿠키·리퍼러는 보내지 않는다.
// - 요청 주소의 출처가 키의 출처와 다르면 보내지 않는다(키 보관소의 출처 검사를 요청마다 한 번 더).
// - 60초 제한(서비스 워커는 긴 요청 중 끝날 수 있다)과 부르는 쪽의 중단 신호를 함께 쓴다.
import { LlmProviderError, type LlmProviderErrorReason } from '../../provider';

export const PROVIDER_TIMEOUT_MS = 60_000;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export class OriginMismatchError extends Error {
  constructor() {
    super('origin-mismatch');
    this.name = 'OriginMismatchError';
  }
}

/** SDK 제공자에 넣는 fetch: 출처 고정·리다이렉트 차단·쿠키/리퍼러 없음·시간 제한 */
export function secureFetch(
  origin: string,
  base: FetchLike = (input, init) => fetch(input, init),
  timeoutMs = PROVIDER_TIMEOUT_MS,
): FetchLike {
  return (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url).origin !== origin) return Promise.reject(new OriginMismatchError());
    const timeout = AbortSignal.timeout(timeoutMs);
    const caller = init.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
    return base(input, {
      ...init,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal,
    }).catch((error: unknown) => {
      // Chrome은 연결 거부 등 응답을 받기 전의 네트워크 오류를 TypeError로만 알린다.
      if (error instanceof TypeError && !signal.aborted) throw new LlmProviderError('connection-failed');
      throw error;
    });
  };
}

/** HTTP 상태와 응답 본문(판정용) → 이유 */
export function reasonForStatus(status: number | undefined, body: string = ''): LlmProviderErrorReason {
  if (status === 401 || status === 403) return 'auth-failed';
  if (status === 429) return 'rate-limited';
  if (status === 413) return 'too-long';
  if (
    status === 400 &&
    /context.?length|prompt is too long|too many tokens|maximum context|exceeds the (?:model's )?(?:maximum|context)|input token count/i.test(
      body,
    )
  )
    return 'too-long';
  return 'error';
}

/** null인 칸을 지운다(선택 칸을 null로 채우는 모델이 있다. 검증은 zod가 한다) */
export function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) if (item !== null) out[key] = dropNulls(item);
    return out;
  }
  return value;
}
