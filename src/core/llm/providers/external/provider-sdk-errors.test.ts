import { expect, it, vi } from 'vitest';
import { APICallError, NoObjectGeneratedError } from 'ai';
import { DEFAULT_LLM_CONFIG } from '../../llm-config';
import { createExternalProvider, type ExternalDeps } from './provider';

const sdk = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: sdk.generate,
}));

function setup() {
  const reservation = { id: 1 };
  const settle = vi.fn(async () => undefined);
  const usage = { reserve: vi.fn(async () => ({ ok: true, reservation })), settle } as unknown as ExternalDeps['usage'];
  const external = createExternalProvider({
    config: async () => ({ ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'test-model' } }),
    vault: {
      status: async () => ({
        exists: true,
        unlocked: true,
        items: { openai: { last4: 'test', origin: 'https://api.openai.com' } },
      }),
      getKey: async () => ({ ok: true, key: 'test-key' }),
    },
    hasPermission: async () => true,
    usage,
  });
  return { reservation, settle, external };
}

const request = { system: 'system', prompt: 'page', jsonSchema: { type: 'object' } };

it('SDK가 본문 없이 인증 오류를 전달하면 재시도 없이 한 번만 실패로 정산한다', async () => {
  sdk.generate.mockReset();
  sdk.generate.mockRejectedValueOnce(
    new APICallError({
      message: 'authentication rejected',
      url: 'https://api.openai.com/v1/responses',
      requestBodyValues: {},
      statusCode: 401,
    }),
  );
  const { reservation, settle, external } = setup();
  await expect(external.generate(request)).rejects.toMatchObject({
    reason: 'auth-failed',
  });
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(settle).toHaveBeenCalledExactlyOnceWith(reservation, null, false);
});

it('출력 파싱 중 예상치 못한 오류가 나면 응답을 반환하지 않고 실패로 정산한다', async () => {
  sdk.generate.mockReset();
  sdk.generate.mockResolvedValueOnce({
    get output() {
      throw new Error('unexpected output error');
    },
  });
  const { reservation, settle, external } = setup();
  await expect(external.generate(request)).rejects.toMatchObject({ reason: 'error' });
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(settle).toHaveBeenCalledExactlyOnceWith(reservation, null, false);
});

it('SDK가 Error 객체가 아닌 값을 던져도 내부 값을 드러내지 않고 실패로 정산한다', async () => {
  sdk.generate.mockReset();
  sdk.generate.mockRejectedValueOnce('server details: test-key');
  const { reservation, settle, external } = setup();
  const error = await external.generate(request).catch((caught: unknown) => caught);
  expect(error).toMatchObject({ reason: 'error' });
  expect(JSON.stringify(error)).not.toContain('test-key');
  expect(settle).toHaveBeenCalledExactlyOnceWith(reservation, null, false);
});

it('SDK가 생성된 원문 없이 형식 오류를 알리면 빈 원문을 반환하고 사용량을 정산한다', async () => {
  sdk.generate.mockReset();
  sdk.generate.mockRejectedValueOnce(
    new NoObjectGeneratedError({
      response: undefined as never,
      usage: undefined as never,
      finishReason: undefined as never,
    }),
  );
  const { reservation, settle, external } = setup();
  await expect(external.generate(request)).resolves.toBe('');
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(settle).toHaveBeenCalledExactlyOnceWith(reservation, null, true);
});
