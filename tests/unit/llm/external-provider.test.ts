// 5.9(PLAN.md 11.8): 외부 제공자 계약 시험(가짜 fetch). 요청 모양, 키는 헤더로만, 리다이렉트 차단, 실제 요청 주소로 키를
// 받는지, status는 네트워크를 쓰지 않는지, HTTP 상태 → 이유, 호환 서버의 스키마 미지원 대체, 시간 초과, 키 유출 점검.
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLlmClient } from '../../../src/core/llm/client';
import { DEFAULT_LLM_CONFIG, type LlmConfig } from '../../../src/core/llm/llm-config';
import { createExternalProvider } from '../../../src/core/llm/providers/external/provider';
import { forAnthropic } from '../../../src/core/llm/providers/external/schema';
import { runLlmTask } from '../../../src/core/llm/run-task';
import { LLM_TASKS } from '../../../src/core/llm/tasks';
import type { ProviderRequest } from '../../../src/core/llm/provider';
import { createVault, type Area, type VaultProvider } from '../../../src/core/vault/vault';

const KEY = 'sk-CONTRACT-9b8c7d6e5f4a3b2c1d0e';

function memoryArea(): Area {
  const data: Record<string, unknown> = {};
  return {
    async get(key) {
      return { [key]: structuredClone(data[key]) };
    },
    async set(items) {
      Object.assign(data, structuredClone(items));
    },
    async remove(key) {
      delete data[key];
    },
  };
}

interface Call {
  url: string;
  init: RequestInit & { headers: Record<string, string> };
  body: Record<string, unknown>;
}

async function setup(
  provider: VaultProvider,
  options: {
    responses?: Array<{ status: number; json?: unknown; text?: string } | Error>;
    config?: Partial<LlmConfig>;
    permission?: boolean;
    lock?: boolean;
    timeoutMs?: number;
    hang?: boolean;
  } = {},
) {
  const vault = createVault({
    local: memoryArea(),
    session: memoryArea(),
    storageReady: async () => true,
    iterations: 1000,
  });
  await vault.setup('correct horse battery');
  const baseUrl = 'https://llm.example.org/v1';
  await vault.setKey(provider, KEY, provider === 'openai_compatible' ? baseUrl : undefined);
  if (options.lock) await vault.lock();
  const getKey = vi.spyOn(vault, 'getKey');
  const calls: Call[] = [];
  const queue = [...(options.responses ?? [])];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init: init as Call['init'], body: JSON.parse(String(init.body)) });
    if (options.hang)
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
      );
    const next = queue.shift() ?? { status: 200, json: okBody(provider) };
    if (next instanceof Error) throw next;
    return new Response(next.text ?? JSON.stringify(next.json), { status: next.status });
  });
  const config: LlmConfig = {
    ...DEFAULT_LLM_CONFIG,
    activeExternal: provider,
    models: { [provider]: provider === 'google' ? 'gemini-test' : 'test-model' },
    ...(provider === 'openai_compatible' ? { compatibleBaseUrl: baseUrl } : {}),
    ...options.config,
  };
  const hasPermission = vi.fn(async () => options.permission ?? true);
  const external = createExternalProvider({
    vault,
    config: async () => config,
    hasPermission,
    fetch,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  return { external, calls, fetch, getKey, hasPermission, vault };
}

const ANSWER = { title: '제목', authors: ['김철수'], subtitle: null };
function okBody(provider: VaultProvider) {
  const text = JSON.stringify(ANSWER);
  if (provider === 'anthropic') return { stop_reason: 'end_turn', content: [{ type: 'text', text }] };
  if (provider === 'google') return { candidates: [{ content: { parts: [{ text }] } }] };
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

const REQUEST: ProviderRequest = {
  system: 'system text',
  prompt: 'page text',
  jsonSchema: z.toJSONSchema(z.object({ title: z.string().max(10), authors: z.array(z.string()) })) as Record<
    string,
    unknown
  >,
};

describe('외부 제공자 요청(5.9)', () => {
  it.each([
    ['openai', 'https://api.openai.com/v1/chat/completions', 'authorization', `Bearer ${KEY}`],
    ['anthropic', 'https://api.anthropic.com/v1/messages', 'x-api-key', KEY],
    [
      'google',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
      'x-goog-api-key',
      KEY,
    ],
    ['openai_compatible', 'https://llm.example.org/v1/chat/completions', 'authorization', `Bearer ${KEY}`],
  ] as const)(
    '%s: 주소·헤더의 키·리다이렉트 차단, 키는 주소·본문에 없다, 실제 주소로 키를 받는다',
    async (provider, url, header, value) => {
      const { external, calls, getKey } = await setup(provider);
      const text = await external.generate(REQUEST);
      expect(JSON.parse(text)).toEqual({ title: '제목', authors: ['김철수'] });
      expect(calls).toHaveLength(1);
      const [call] = calls;
      expect(call?.url).toBe(url);
      expect(call?.init.headers[header]).toBe(value);
      expect(call?.init).toMatchObject({
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      expect(call?.url).not.toContain(KEY);
      expect(JSON.stringify(call?.body)).not.toContain(KEY);
      expect(getKey).toHaveBeenCalledWith(provider, url);
    },
  );

  it('요청 본문: 제공자마다의 구조화 출력 칸', async () => {
    const anthropic = await setup('anthropic');
    await anthropic.external.generate(REQUEST);
    expect(anthropic.calls[0]?.body).toMatchObject({
      model: 'test-model',
      system: 'system text',
      messages: [{ role: 'user', content: 'page text' }],
      output_config: { format: { type: 'json_schema' } },
    });
    expect(anthropic.calls[0]?.init.headers['anthropic-version']).toBe('2026-10-21');
    const google = await setup('google');
    await google.external.generate(REQUEST);
    expect(google.calls[0]?.body).toMatchObject({
      systemInstruction: { parts: [{ text: 'system text' }] },
      generationConfig: { responseMimeType: 'application/json' },
    });
    const openai = await setup('openai');
    await openai.external.generate(REQUEST);
    expect(openai.calls[0]?.body).toMatchObject({
      response_format: { type: 'json_schema', json_schema: { name: 'result', strict: false } },
      messages: [
        { role: 'system', content: 'system text' },
        { role: 'user', content: 'page text' },
      ],
    });
  });

  it('status는 네트워크를 쓰지 않고 설정·잠금·키·권한으로 정한다', async () => {
    expect((await (await setup('openai')).external.status()).available).toBe(true);
    expect((await (await setup('openai', { lock: true })).external.status()).reason).toBe('locked');
    expect((await (await setup('openai', { permission: false })).external.status()).reason).toBe('no-permission');
    expect((await (await setup('openai', { config: { activeExternal: null } })).external.status()).reason).toBe(
      'not-configured',
    );
    expect((await (await setup('openai', { config: { models: {} } })).external.status()).reason).toBe('not-configured');
    // 키를 넣은 뒤 호환 서버 주소를 바꾸면 그 키를 쓰지 않는다
    const moved = await setup('openai_compatible', { config: { compatibleBaseUrl: 'https://other.example.org/v1' } });
    expect((await moved.external.status()).reason).toBe('not-configured');
    expect(moved.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [401, '', 'auth-failed'],
    [403, '', 'auth-failed'],
    [429, '', 'rate-limited'],
    [413, '', 'too-long'],
    [400, '{"error":{"message":"prompt is too long: 250000 tokens"}}', 'too-long'],
    [400, '{"error":{"code":"context_length_exceeded"}}', 'too-long'],
    [400, '{"error":"bad"}', 'error'],
    [500, '', 'error'],
    [529, '', 'error'],
  ])('HTTP %i → %s', async (status, text, reason) => {
    const { external } = await setup('anthropic', { responses: [{ status, text }] });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({
      reason: reason === 'too-long' ? 'too-long' : reason,
    });
  });

  it('호환 서버가 스키마 형식을 받지 않으면(400) JSON 객체 형식으로 한 번 더, 5xx면 다시 하지 않는다', async () => {
    const fallback = await setup('openai_compatible', {
      responses: [{ status: 400, text: '{"error":"response_format json_schema is not supported"}' }],
    });
    await fallback.external.generate(REQUEST);
    expect(fallback.calls).toHaveLength(2);
    expect(fallback.calls[1]?.body.response_format).toEqual({ type: 'json_object' });
    const server = await setup('openai_compatible', { responses: [{ status: 503, text: 'schema' }] });
    await expect(server.external.generate(REQUEST)).rejects.toMatchObject({ reason: 'error' });
    expect(server.calls).toHaveLength(1);
  });

  it('시간 초과는 timeout', async () => {
    const { external } = await setup('openai', { hang: true, timeoutMs: 20 });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('거부·차단은 이유 오류(error)', async () => {
    const refused = await setup('anthropic', {
      responses: [{ status: 200, json: { stop_reason: 'refusal', content: [] } }],
    });
    await expect(refused.external.generate(REQUEST)).rejects.toMatchObject({ reason: 'error' });
    const blocked = await setup('google', {
      responses: [{ status: 200, json: { promptFeedback: { blockReason: 'SAFETY' } } }],
    });
    await expect(blocked.external.generate(REQUEST)).rejects.toMatchObject({ reason: 'error' });
  });

  it('fetch 오류 문구에 키·주소가 있어도 결과·오류·콘솔에 나오지 않는다(llm-run까지)', async () => {
    const leak = new Error(`request to https://api.openai.com/v1/chat/completions?key=${KEY} failed with ${KEY}`);
    const { external } = await setup('openai', { responses: [leak, leak, leak] });
    const logs: unknown[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => logs.push(args)),
    );
    const thrown = await external.generate(REQUEST).catch((error: Error) => error);
    expect(String((thrown as Error).message)).not.toContain(KEY);
    const client = createLlmClient({ providers: { external } });
    const result = await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input: { text: '본문' } });
    spies.forEach((spy) => spy.mockRestore());
    expect(result).toEqual({ ok: false, reason: 'error' });
    expect(JSON.stringify([result, logs])).not.toContain(KEY);
  });

  it('형식 실패는 래퍼가 최대 3번까지만 부른다(과금 보호)', async () => {
    const bad = { status: 200, json: { choices: [{ message: { content: 'not json' } }] } };
    const { external, calls } = await setup('openai', { responses: [bad, bad, bad, bad] });
    const client = createLlmClient({ providers: { external } });
    expect(await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input: { text: '본문' } })).toEqual({
      ok: false,
      reason: 'invalid-output',
    });
    expect(calls).toHaveLength(3);
  });
});

describe('Anthropic 스키마 정리', () => {
  it.each(LLM_TASKS.map((task) => [task.name, task] as const))(
    '%s: 제약 키워드를 떼고 객체마다 additionalProperties:false, 칸 이름은 그대로',
    (_name, task) => {
      const original = z.toJSONSchema(task.output) as Record<string, unknown>;
      const cleaned = forAnthropic(original);
      const text = JSON.stringify(cleaned);
      expect(text).not.toMatch(/"(minLength|maxLength|minimum|maximum|multipleOf|maxItems|\$schema)"/);
      const objects: Array<Record<string, unknown>> = [];
      const collect = (node: unknown) => {
        if (Array.isArray(node)) node.forEach(collect);
        else if (node && typeof node === 'object') {
          const record = node as Record<string, unknown>;
          if (record.type === 'object') objects.push(record);
          Object.values(record).forEach(collect);
        }
      };
      collect(cleaned);
      expect(objects.length).toBeGreaterThan(0);
      for (const object of objects) expect(object.additionalProperties).toBe(false);
      expect(Object.keys((cleaned.properties ?? {}) as object)).toEqual(
        Object.keys((original.properties ?? {}) as object),
      );
    },
  );
});
