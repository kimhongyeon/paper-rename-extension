// 5.2b(PLAN.md 11.4.1): BUILTIN_KOREAN_ENABLED가 false일 때. 한국어 입력은 내장 모델을 부르지 않고 unsupported-language,
// 영어는 그대로, 외부가 있으면 외부로 간다. 플래그가 true인 경우는 chrome-builtin.test.ts가 본다(지우지 않는다).
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLlmClient } from '../../../src/core/llm/client';
import { untrusted } from '../../../src/core/llm/prompt';
import { createChromeBuiltinProvider, type LanguageModelApi } from '../../../src/core/llm/providers/chrome-builtin';
import { fakeProvider } from '../../helpers/fake-llm';

vi.mock('../../../src/core/llm/config', () => ({ BUILTIN_KOREAN_ENABLED: false }));

function fakeModel() {
  const created: object[] = [];
  const api: LanguageModelApi = {
    availability: async () => 'available',
    create: async (options?: object) => {
      created.push(options ?? {});
      return {
        contextWindow: 9216,
        contextUsage: 0,
        measureContextUsage: async () => 10,
        prompt: async () => '{"title":"T"}',
        destroy: () => undefined,
      };
    },
  };
  return { api, created };
}
const KO = untrusted('한국고고학보 제128집 백제 한성기 몽촌토성의 축조 목적과 기능 김영희');
const EN = untrusted('Journal of Archaeological Science, Energy = Mass, John Smith');
const req = (prompt: string, trigger: 'user' | 'auto' = 'user') => ({
  task: 't',
  trigger,
  schema: z.object({ title: z.string() }),
  system: 'Return the title.',
  prompt,
});

describe('BUILTIN_KOREAN_ENABLED = false', () => {
  it('한국어 입력은 세션도 만들지 않고 unsupported-language', async () => {
    const { api, created } = fakeModel();
    const provider = createChromeBuiltinProvider(() => api);
    await provider.status(); // 창 크기 읽기용 세션 하나
    created.length = 0;
    await expect(provider.countTokens('sys', KO)).rejects.toMatchObject({ reason: 'unsupported-language' });
    await expect(provider.generate({ system: 'sys', prompt: KO, jsonSchema: {} })).rejects.toMatchObject({
      reason: 'unsupported-language',
    });
    expect(created).toHaveLength(0);
    expect(await createLlmClient({ providers: { builtin: provider } }).generateObject(req(KO))).toEqual({
      ok: false,
      reason: 'unsupported-language',
    });
    expect(created).toHaveLength(0);
  });

  it('영어 입력은 그대로 내장 모델로', async () => {
    const { api, created } = fakeModel();
    expect(
      await createLlmClient({ providers: { builtin: createChromeBuiltinProvider(() => api) } }).generateObject(req(EN)),
    ).toEqual({
      ok: true,
      value: { title: 'T' },
      provider: 'chrome-builtin',
    });
    expect(created.length).toBeGreaterThan(0);
  });

  it('외부를 쓸 수 있으면 한국어는 외부로(자동 실행은 자동 보강을 켰을 때만)', async () => {
    const { api } = fakeModel();
    const external = fakeProvider({ kind: 'external', replies: ['{"title":"외부"}'] });
    const boosted = createLlmClient({
      providers: { builtin: createChromeBuiltinProvider(() => api), external },
      autoExternal: () => true,
    });
    expect(await boosted.generateObject(req(KO, 'auto'))).toEqual({
      ok: true,
      value: { title: '외부' },
      provider: 'openai',
    });
    const external2 = fakeProvider({ kind: 'external', replies: ['{"title":"외부"}'] });
    const plain = createLlmClient({
      providers: { builtin: createChromeBuiltinProvider(() => fakeModel().api), external: external2 },
    });
    expect(await plain.generateObject(req(KO, 'auto'))).toEqual({ ok: false, reason: 'unsupported-language' });
    expect(external2.calls).toHaveLength(0);
  });
});
