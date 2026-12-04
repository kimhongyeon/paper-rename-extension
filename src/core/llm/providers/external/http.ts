// 외부 제공자의 모든 요청이 거치는 감싸개(PLAN.md 11.7·11.8, 5.9).
// - redirect: 'error': 브라우저는 다른 출처로 리다이렉트될 때 Authorization만 지우고 x-api-key·x-goog-api-key 같은 헤더는
//   그대로 보낸다. 출처 검사(키 보관소)는 첫 요청만 보므로 리다이렉트를 막아 키가 다른 곳으로 가지 않게 한다.
// - 키는 헤더로만(주소의 쿼리에 넣지 않는다, 부르는 쪽 규칙). 쿠키·리퍼러를 보내지 않는다.
// - 60초 제한(서비스 워커는 긴 요청 중 끝날 수 있다)과 부르는 쪽의 중단 신호를 함께 쓴다.
// - 실패는 닫힌 이유 목록으로만 바꾼다. 오류 문구·주소·응답 본문은 위로 올리지 않는다(화면으로 가지 않는다).
import { LlmProviderError, type LlmProviderErrorReason } from '../../provider';

export const PROVIDER_TIMEOUT_MS = 60_000;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface HttpRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** HTTP 상태와 본문(앞부분만, 판정용) → 이유. 성공이면 null */
export function reasonForStatus(status: number, body: string): LlmProviderErrorReason | null {
  if (status >= 200 && status < 300) return null;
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

/**
 * 요청 하나. 성공하면 JSON 본문, 실패하면 이유를 붙인 LlmProviderError(문구는 이유뿐).
 * onStatus: 상태와 본문 앞부분을 부르는 쪽이 따로 판정해야 할 때(호환 서버의 스키마 미지원 400)
 */
export async function providerFetch(
  fetchImpl: FetchLike,
  request: HttpRequest,
  signal?: AbortSignal,
  timeoutMs: number = PROVIDER_TIMEOUT_MS,
): Promise<{ ok: true; json: unknown } | { ok: false; status: number; body: string }> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: combined,
    });
  } catch {
    if (signal?.aborted) throw new LlmProviderError('error', 'aborted');
    if (timeout.aborted) throw new LlmProviderError('timeout');
    throw new LlmProviderError('error');
  }
  if (response.status >= 200 && response.status < 300) {
    try {
      return { ok: true, json: await response.json() };
    } catch {
      throw new LlmProviderError('error');
    }
  }
  let body: string;
  try {
    body = (await response.text()).slice(0, 2000);
  } catch {
    body = '';
  }
  return { ok: false, status: response.status, body };
}

/** 실패 응답을 이유 오류로 */
export function failure(status: number, body: string): LlmProviderError {
  return new LlmProviderError(reasonForStatus(status, body) ?? 'error');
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

/** 모델이 낸 글에서 JSON을 꺼내 null을 지운 글로. JSON이 아니면 그대로(래퍼가 형식 실패로 다시 부른다) */
export function normalizeJsonText(text: string): string {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.stringify(dropNulls(JSON.parse(trimmed)));
  } catch {
    return text;
  }
}
