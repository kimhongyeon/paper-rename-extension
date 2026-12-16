import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropNulls, OriginMismatchError, reasonForStatus, secureFetch } from './http';

afterEach(() => vi.unstubAllGlobals());

describe('외부 AI 요청 보호', () => {
  it('Request 입력에도 출처를 검사하고 보안 옵션을 강제한다', async () => {
    const base = vi.fn().mockResolvedValue(new Response('ok'));
    const guarded = secureFetch('https://api.example.com', base);
    const signal = new AbortController().signal;
    const request = new Request('https://api.example.com/v1');
    await guarded(request, { signal, credentials: 'include', redirect: 'follow' });
    expect(base).toHaveBeenCalledWith(
      request,
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      }),
    );
    await expect(guarded(new Request('https://other.example/v1'))).rejects.toBeInstanceOf(OriginMismatchError);
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('Request에 담긴 POST 본문과 헤더, 취소 신호를 유지한다', async () => {
    const controller = new AbortController();
    const request = new Request('https://api.example.com/v1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"model":"test"}',
      signal: controller.signal,
    });
    const guarded = secureFetch('https://api.example.com', async (input, init) => {
      const outgoing = new Request(input, init);
      expect(outgoing.method).toBe('POST');
      expect(outgoing.headers.get('Content-Type')).toBe('application/json');
      expect(await outgoing.text()).toBe('{"model":"test"}');
      controller.abort();
      expect(outgoing.signal.aborted).toBe(true);
      return new Response('ok');
    });
    await guarded(request);
  });

  it('별도 fetch가 없으면 전역 fetch를 사용한다', async () => {
    const base = vi.fn().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', base);
    await secureFetch('https://api.example.com')('https://api.example.com/v1');
    expect(base).toHaveBeenCalledOnce();
  });

  it('네트워크 실패와 명시적으로 중단한 요청을 구분한다', async () => {
    const failure = new TypeError('network');
    const guarded = secureFetch('https://api.example.com', vi.fn().mockRejectedValue(failure));
    await expect(guarded('https://api.example.com/v1')).rejects.toMatchObject({ reason: 'connection-failed' });
    const controller = new AbortController();
    controller.abort();
    await expect(guarded('https://api.example.com/v1', { signal: controller.signal })).rejects.toBe(failure);
  });

  it('상태 코드와 입력 초과 응답을 분류하고 null 속성만 제거한다', () => {
    expect([401, 403, 429, 413, 500].map((status) => reasonForStatus(status))).toEqual([
      'auth-failed',
      'auth-failed',
      'rate-limited',
      'too-long',
      'error',
    ]);
    expect(reasonForStatus(400, 'maximum context length exceeded')).toBe('too-long');
    expect(dropNulls({ a: null, b: [{ c: null, d: 0 }, null] })).toEqual({ b: [{ d: 0 }, null] });
  });
});
