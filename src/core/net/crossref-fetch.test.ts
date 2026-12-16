// 6.4: Crossref 조회 하나로 모은 것(다운로드 쪽 보강과 PDF 서지 사슬이 같이 쓴다).
import { describe, expect, it, vi } from 'vitest';
import { CROSSREF_RESPONSE_MAX_BYTES, fetchCrossrefWork } from './crossref-fetch';

const respond = (status: number, body = '{}') => new Response(body, { status });

describe('fetchCrossrefWork', () => {
  it('DOI만 담아 쿠키 없이 부르고 JSON을 돌려준다', async () => {
    const calls: [string, RequestInit][] = [];
    const result = await fetchCrossrefWork('https://doi.org/10.1234/ABC.1', {
      fetch: async (url, init) => {
        calls.push([url, init]);
        return respond(200, '{"message":{"title":["T"]}}');
      },
    });
    expect(result).toEqual({ ok: true, payload: { message: { title: ['T'] } } });
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.crossref.org/works/10.1234%2FABC.1');
    expect(init.credentials).toBe('omit');
    expect(init.headers).toEqual({ Accept: 'application/json' });
  });

  it('상태마다 이유를 돌려준다', async () => {
    const run = (status: number, body?: string) =>
      fetchCrossrefWork('10.1234/x', { fetch: async () => respond(status, body) });
    expect(await run(404)).toEqual({ ok: false, reason: 'not-found' });
    expect(await run(429)).toEqual({ ok: false, reason: 'rate-limited' });
    expect(await run(500)).toEqual({ ok: false, reason: 'error' });
    expect(await run(200, 'not json')).toEqual({ ok: false, reason: 'error' });
    expect(await run(200, 'x'.repeat(CROSSREF_RESPONSE_MAX_BYTES + 1))).toEqual({ ok: false, reason: 'error' });
  });

  it('DOI가 아니면 부르지 않는다', async () => {
    let called = 0;
    const result = await fetchCrossrefWork('not a doi', {
      fetch: async () => {
        called++;
        return respond(200);
      },
    });
    expect(result).toEqual({ ok: false, reason: 'invalid-doi' });
    expect(called).toBe(0);
  });

  it('시간을 넘기면 timeout, 취소하면 aborted', async () => {
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
      );
    expect(await fetchCrossrefWork('10.1234/x', { fetch: hang, timeoutMs: 10 })).toEqual({
      ok: false,
      reason: 'timeout',
    });
    const controller = new AbortController();
    const pending = fetchCrossrefWork('10.1234/x', { fetch: hang, timeoutMs: 5000, signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'aborted' });
    expect(await fetchCrossrefWork('10.1234/x', { fetch: hang, signal: controller.signal })).toEqual({
      ok: false,
      reason: 'aborted',
    });
  });
});

it('fetch가 없거나 네트워크가 끊기면 일반 오류를 반환한다', async () => {
  const doi = '10.1111/doc';
  vi.stubGlobal('fetch', undefined);
  try {
    expect(await fetchCrossrefWork(doi)).toEqual({ ok: false, reason: 'error' });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(
    await fetchCrossrefWork(doi, {
      fetch: async () => {
        throw new Error('offline');
      },
    }),
  ).toEqual({ ok: false, reason: 'error' });
});
