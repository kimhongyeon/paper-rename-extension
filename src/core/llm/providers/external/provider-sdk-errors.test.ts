import { expect, it, vi } from 'vitest';
import { APICallError } from 'ai';
import { DEFAULT_LLM_CONFIG } from '../../llm-config';
import { createExternalProvider, type ExternalDeps } from './provider';

const sdk = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: sdk.generate,
}));

it('SDK가 본문 없이 인증 오류를 전달하면 재시도 없이 한 번만 실패로 정산한다', async () => {
  sdk.generate.mockRejectedValueOnce(
    new APICallError({
      message: 'authentication rejected',
      url: 'https://api.openai.com/v1/responses',
      requestBodyValues: {},
      statusCode: 401,
    }),
  );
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
  await expect(
    external.generate({ system: 'system', prompt: 'page', jsonSchema: { type: 'object' } }),
  ).rejects.toMatchObject({
    reason: 'auth-failed',
  });
  expect(sdk.generate).toHaveBeenCalledOnce();
  expect(settle).toHaveBeenCalledExactlyOnceWith(reservation, null, false);
});
