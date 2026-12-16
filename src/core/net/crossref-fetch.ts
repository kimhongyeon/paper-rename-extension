// Crossref works 조회(PLAN.md 10.1, 12.3). 다운로드 쪽 보강(paper-background)과 PDF 서지 결정 사슬(6.4)이 같이 쓴다.
// 요청에 담기는 것은 DOI뿐이다: 쿠키를 싣지 않고(credentials 'omit'), mailto 같은 식별 정보도 넣지 않는다.
// 응답은 크기 상한(1MB)을 두고 읽는다(작업 하나는 수십 KB). Crossref는 CORS를 열어 두어 호스트 권한 없이 부를 수 있다.
import { CROSSREF_FETCH_TIMEOUT_MS } from '../config/timing';
import { CROSSREF_API_BASE } from '../extract/standard/crossref';
import { normalizeDoi } from '../extract/standard/doi';
import { readBoundedText } from './bounded-text';

export const CROSSREF_RESPONSE_MAX_BYTES = 1_000_000;

export type CrossrefFailure = 'invalid-doi' | 'not-found' | 'rate-limited' | 'timeout' | 'aborted' | 'error';
export type CrossrefFetchResult = { ok: true; payload: unknown } | { ok: false; reason: CrossrefFailure };

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface CrossrefFetchOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchCrossrefWork(doi: string, options: CrossrefFetchOptions = {}): Promise<CrossrefFetchResult> {
  const normalized = normalizeDoi(doi);
  if (!normalized) return { ok: false, reason: 'invalid-doi' };
  if (options.signal?.aborted) return { ok: false, reason: 'aborted' };
  const doFetch: FetchLike | undefined = options.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!doFetch) return { ok: false, reason: 'error' };

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? CROSSREF_FETCH_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await doFetch(`${CROSSREF_API_BASE}${encodeURIComponent(normalized)}`, {
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (response.status === 404) return { ok: false, reason: 'not-found' };
    if (response.status === 429) return { ok: false, reason: 'rate-limited' };
    if (!response.ok) return { ok: false, reason: 'error' };
    const text = await readBoundedText(response, CROSSREF_RESPONSE_MAX_BYTES);
    if (!text) return { ok: false, reason: 'error' };
    try {
      return { ok: true, payload: JSON.parse(text) as unknown };
    } catch {
      return { ok: false, reason: 'error' };
    }
  } catch {
    if (options.signal?.aborted) return { ok: false, reason: 'aborted' };
    return { ok: false, reason: timedOut ? 'timeout' : 'error' };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}
