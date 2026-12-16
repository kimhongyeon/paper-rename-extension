// 5.9(PLAN.md 11.8): 외부 제공자 계약 시험. 요청 모양은 AI SDK가 만들고, 우리가 넣은 fetch로 나간다(가짜 fetch로 받는다).
// 키는 헤더로만·리다이렉트 차단·출처 고정, status는 네트워크를 쓰지 않음, HTTP 상태 → 이유, SDK 재시도 0(래퍼가 3회까지),
// 시간 초과, 키 유출 점검.
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLlmClient } from '../../client';
import { DEFAULT_LLM_CONFIG, type LlmConfig } from '../../llm-config';
import { secureFetch } from './http';
import { createExternalProvider, modelFor, type ExternalDeps } from './provider';
import type { ProviderRequest } from '../../provider';
import { runLlmTask } from '../../run-task';
import { LLM_TASKS } from '../../tasks';
import { createVault, type Area, type VaultProvider } from '../../../vault/vault';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createUsageGate, createUsageLedger } from '../../usage/ledger';
import { DEFAULT_USAGE_SETTINGS, type UsageSettings } from '../../usage/limits';

const KEY = 'sk-CONTRACT-9b8c7d6e5f4a3b2c1d0e';
/** 6.6b: 제한 없는 관문(사용 한도 시험은 아래에서 따로) */
const UNLIMITED: ExternalDeps['usage'] = {
  reserve: async (call) => ({
    ok: true,
    reservation: {
      id: 1,
      entry: {
        at: 0,
        provider: call.provider,
        model: call.model,
        task: call.task,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        estimated: true,
        ok: false,
        state: 'reserved',
      },
    },
  }),
  settle: async () => undefined,
};
const BASE = 'https://llm.example.org/v1';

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
  init: RequestInit;
  headers: Headers;
  body: string;
}

type Reply = { status: number; json?: unknown; text?: string } | Error;

const chatCompletion = (content: string) => ({
  id: 'x',
  object: 'chat.completion',
  created: 1,
  model: 'test-model',
  choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
});

async function setup(
  provider: VaultProvider,
  options: {
    replies?: Reply[];
    config?: Partial<LlmConfig>;
    permission?: boolean;
    lock?: boolean;
    timeoutMs?: number;
    hang?: boolean;
    usage?: ExternalDeps['usage'];
  } = {},
) {
  const vault = createVault({
    local: memoryArea(),
    session: memoryArea(),
    storageReady: async () => true,
    iterations: 1000,
  });
  await vault.setup('Correct-Horse-9-Battery');
  await vault.setKey(provider, KEY, provider === 'openai_compatible' ? BASE : undefined);
  if (options.lock) await vault.lock();
  const calls: Call[] = [];
  const queue = [...(options.replies ?? [])];
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init, headers: new Headers(init.headers), body: String(init.body ?? '') });
    if (options.hang)
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted'))),
      );
    const next = queue.shift() ?? { status: 401, text: '{"error":{"message":"bad key"}}' };
    if (next instanceof Error) throw next;
    return new Response(next.text ?? JSON.stringify(next.json), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  const config: LlmConfig = {
    ...DEFAULT_LLM_CONFIG,
    activeExternal: provider,
    models: { [provider]: provider === 'google' ? 'gemini-test' : 'test-model' },
    ...(provider === 'openai_compatible' ? { compatibleBaseUrl: BASE } : {}),
    ...options.config,
  };
  const external = createExternalProvider({
    usage: options.usage ?? UNLIMITED,
    vault,
    config: async () => config,
    hasPermission: async () => options.permission ?? true,
    fetch,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  return { external, calls, fetch, vault, config };
}

const REQUEST: ProviderRequest = {
  system: 'system text',
  prompt: 'page text',
  jsonSchema: z.toJSONSchema(
    z.object({ title: z.string(), authors: z.array(z.string()), subtitle: z.string().optional() }),
  ) as Record<string, unknown>,
};

describe('외부 제공자(AI SDK, 5.9)', () => {
  it('호환 모델 생성기는 주소가 생략돼도 모델 ID를 유지한다', () => {
    const model = modelFor(
      { provider: 'openai_compatible', model: 'local-model', origin: 'https://example.org' },
      KEY,
      vi.fn(),
    );
    expect(model).toMatchObject({ modelId: 'local-model' });
  });

  it('호스트 접근 권한이 없으면 사용량을 예약하거나 외부 요청을 보내지 않는다', async () => {
    const reserve = vi.fn(UNLIMITED.reserve);
    const settle = vi.fn(UNLIMITED.settle);
    const { external, fetch } = await setup('openai', { permission: false, usage: { reserve, settle } });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'no-permission' });
    expect(reserve).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['locked', 'locked'],
    ['no-key', 'not-configured'],
    ['origin-mismatch', 'not-configured'],
  ] as const)('상태 확인 뒤 키 보관소가 %s을 반환하면 네트워크 호출 없이 중단한다', async (vaultReason, reason) => {
    const { external, vault, calls } = await setup('openai');
    vi.spyOn(vault, 'getKey').mockResolvedValueOnce({ ok: false, reason: vaultReason });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason });
    expect(calls).toHaveLength(0);
  });

  it('보관소에서 키를 제거하거나 서버 주소가 유효하지 않으면 호출하지 않는다', async () => {
    const { external, vault, calls } = await setup('openai');
    await vault.removeKey('openai');
    expect((await external.status()).reason).toBe('not-configured');
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'not-configured' });
    expect(calls).toHaveLength(0);
    const invalid = await setup('openai_compatible', { config: { compatibleBaseUrl: 'invalid url' } });
    expect((await invalid.external.status()).reason).toBe('not-configured');
    expect(invalid.calls).toHaveLength(0);
  });

  it('연결 시험 중 보관소 상태 조회가 실패하면 내부 오류를 노출하거나 외부에 요청하지 않는다', async () => {
    const { external, vault, calls } = await setup('openai');
    vi.spyOn(vault, 'status').mockRejectedValueOnce(new Error(`storage failed: ${KEY}`));
    const result = await external.ping();
    expect(result).toEqual({ ok: false, reason: 'error' });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(calls).toHaveLength(0);
    expect((await external.status()).available).toBe(true);
  });

  it('호출하기 전에 중단하면 사용량을 예약하지 않는다', async () => {
    const reserve = vi.fn(UNLIMITED.reserve);
    const { external, calls } = await setup('openai', { usage: { reserve, settle: UNLIMITED.settle } });
    const controller = new AbortController();
    controller.abort();
    await expect(external.generate(REQUEST, controller.signal)).rejects.toMatchObject({ reason: 'error' });
    expect(reserve).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('진행 중인 요청을 취소하면 한 번만 정산하고 응답 내용을 반환하지 않는다', async () => {
    const reserve = vi.fn(UNLIMITED.reserve);
    const settle = vi.fn(UNLIMITED.settle);
    const { external, calls } = await setup('openai_compatible', { hang: true, usage: { reserve, settle } });
    const controller = new AbortController();
    const result = external.generate(REQUEST, controller.signal).catch((error: unknown) => error);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    controller.abort();
    expect(await result).toMatchObject({ reason: 'error' });
    expect(reserve).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.any(Object), null, false);
    expect(JSON.stringify(await result)).not.toContain(KEY);
  });

  it('제공자 ID는 연결된 모델 설정을 확인한 뒤 갱신한다', async () => {
    const { external } = await setup('anthropic');
    await external.status();
    expect(external.id).toBe('anthropic');
  });
  it.each([
    ['openai', 'https://api.openai.com', 'authorization', `Bearer ${KEY}`],
    ['anthropic', 'https://api.anthropic.com', 'x-api-key', KEY],
    ['google', 'https://generativelanguage.googleapis.com', 'x-goog-api-key', KEY],
    ['openai_compatible', 'https://llm.example.org', 'authorization', `Bearer ${KEY}`],
  ] as const)(
    '%s: 그 출처로만, 키는 헤더로만, 리다이렉트 차단·쿠키/리퍼러 없음',
    async (provider, origin, header, value) => {
      const { external, calls } = await setup(provider);
      await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'auth-failed' });
      expect(calls).toHaveLength(1);
      const [call] = calls;
      expect(new URL(call?.url ?? '').origin).toBe(origin);
      expect(call?.headers.get(header)).toBe(value);
      expect(call?.url).not.toContain(KEY);
      expect(call?.body).not.toContain(KEY);
      expect(call?.init).toMatchObject({ redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
    },
  );

  it.each(['extract-bib', 'pdf-bib', 'ocr-bib'])(
    'OpenAI %s: 선택 칸도 required에 넣고 null을 허용한다',
    async (task) => {
      const { external, calls } = await setup('openai');
      const output = LLM_TASKS.find((item) => item.name === task)!.output;
      const schema = z.toJSONSchema(output);
      await expect(external.generate({ ...REQUEST, jsonSchema: schema })).rejects.toMatchObject({
        reason: 'auth-failed',
      });
      const format = JSON.parse(calls[0]!.body).text.format;
      expect(format.strict).toBe(true);
      expect(format.schema.required).toEqual(Object.keys(format.schema.properties));
      expect(format.schema.properties.title.type).toBe('string');
      expect(format.schema.properties.authors.type).toBe('array');
      expect(format.schema.properties.subtitle.anyOf).toContainEqual({ type: 'null' });
      if (task !== 'extract-bib') expect(format.schema.properties.type.anyOf).toContainEqual({ type: 'null' });
      expect(schema).toEqual(z.toJSONSchema(output));
    },
  );

  it('OpenAI 스키마의 필수 목록이 없으면 모든 칸을 null 허용으로 보낸다', async () => {
    const { external, calls } = await setup('openai');
    const schema = { type: 'object', properties: { title: { type: 'string' } } };
    await expect(external.generate({ ...REQUEST, jsonSchema: schema })).rejects.toMatchObject({
      reason: 'auth-failed',
    });
    expect(JSON.parse(calls[0]!.body).text.format.schema).toMatchObject({
      required: ['title'],
      properties: { title: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
    });
  });

  it('속성 목록이 없는 OpenAI 스키마는 변경하지 않고 전달한다', async () => {
    const { external, calls } = await setup('openai');
    const schema = { type: 'object', additionalProperties: true };
    await expect(external.generate({ ...REQUEST, jsonSchema: schema })).rejects.toMatchObject({
      reason: 'auth-failed',
    });
    expect(JSON.parse(calls[0]!.body).text.format.schema).toEqual(schema);
  });

  // 6.4: 스캔본 첫 쪽 OCR. 이미지가 실제로 요청 본문에 들어가는지(제공자마다 모양은 SDK가 정한다)
  const IMAGE = { mediaType: 'image/jpeg', base64: '/9j/4AAQSkZJRgABAQAAAQABAAD' };
  it.each([
    ['openai', (body: string) => body.includes(`data:image/jpeg;base64,${IMAGE.base64}`)],
    [
      'anthropic',
      (body: string) => /"media_type":"image\/jpeg"/.test(body) && body.includes(`"data":"${IMAGE.base64}"`),
    ],
    ['google', (body: string) => /"mimeType":"image\/jpeg"/.test(body) && body.includes(`"data":"${IMAGE.base64}"`)],
  ] as const)('%s: 이미지를 받고(vision), 글과 이미지를 한 요청에 담는다', async (provider, hasImage) => {
    const { external, calls } = await setup(provider);
    expect((await external.status()).capabilities.vision).toBe(true);
    await expect(external.generate({ ...REQUEST, images: [IMAGE] })).rejects.toMatchObject({ reason: 'auth-failed' });
    expect(calls).toHaveLength(1);
    const body = calls[0]?.body ?? '';
    expect(hasImage(body)).toBe(true);
    expect(body).toContain('page text');
  });

  it('이미지가 없으면 이미지 조각을 넣지 않는다', async () => {
    const { external, calls } = await setup('anthropic');
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'auth-failed' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).not.toContain('"type":"image"');
  });

  it('OpenAI 호환 서버는 이미지를 받지 않는 것으로 보고, 이미지가 오면 보내지 않는다', async () => {
    const { external, calls } = await setup('openai_compatible');
    expect((await external.status()).capabilities.vision).toBe(false);
    await expect(external.generate({ ...REQUEST, images: [IMAGE] })).rejects.toMatchObject({ reason: 'error' });
    expect(calls).toHaveLength(0);
  });

  it('Anthropic은 브라우저 직접 호출 헤더를 보낸다', async () => {
    const { external, calls } = await setup('anthropic');
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'auth-failed' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
  });

  it('답(JSON)을 받아 null 칸을 지워 넘긴다(호환 서버)', async () => {
    const { external, calls } = await setup('openai_compatible', {
      replies: [{ status: 200, json: chatCompletion('{"title":"제목","authors":["김철수"],"subtitle":null}') }],
    });
    expect(JSON.parse(await external.generate(REQUEST))).toEqual({ title: '제목', authors: ['김철수'] });
    expect(calls[0]?.url).toBe('https://llm.example.org/v1/chat/completions');
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({ model: 'test-model' });
  });

  it('status는 네트워크를 쓰지 않고 설정·잠금·키·권한으로 정한다', async () => {
    expect((await (await setup('openai')).external.status()).available).toBe(true);
    expect((await (await setup('openai', { lock: true })).external.status()).reason).toBe('locked');
    expect((await (await setup('openai', { permission: false })).external.status()).reason).toBe('no-permission');
    expect((await (await setup('openai', { config: { activeExternal: null } })).external.status()).reason).toBe(
      'not-configured',
    );
    expect((await (await setup('openai', { config: { models: {} } })).external.status()).reason).toBe('not-configured');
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
    [500, '{"error":"server"}', 'error'],
  ])('HTTP %i → %s, SDK는 다시 부르지 않는다', async (status, text, reason) => {
    const { external, calls } = await setup('openai_compatible', { replies: [{ status, text: text || '{}' }] });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason });
    expect(calls).toHaveLength(1);
  });

  it.each([true, false])('호환 서버의 추론 끄기 설정을 구조화된 요청에 반영한다 (%s)', async (disabled) => {
    const reply = { status: 200, json: chatCompletion('{"ok":true}') };
    const { external, calls } = await setup('openai_compatible', {
      config: { compatibleDisableReasoning: disabled },
      replies: [reply, reply],
    });
    expect(await external.ping()).toEqual({ ok: true });
    await external.generate(REQUEST);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const body = JSON.parse(call.body);
      expect(body.response_format.type).toBe('json_schema');
      expect(body.reasoning_effort).toBe(disabled ? 'none' : undefined);
    }
  });

  it('호환 서버의 추론만 있는 응답은 답변으로 쓰지 않고 재전송하지 않는다', async () => {
    const json = chatCompletion('');
    Object.assign(json.choices[0]!.message, { reasoning_content: '{"ok":true}' });
    const reply = { status: 200, json };
    const { external, calls } = await setup('openai_compatible', { replies: [reply, reply] });
    expect(await external.ping()).toEqual({ ok: false, reason: 'empty-response' });
    const client = createLlmClient({ providers: { external } });
    expect(await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input: { text: '본문' } })).toEqual({
      ok: false,
      reason: 'empty-response',
    });
    expect(calls).toHaveLength(2);
  });

  it('브라우저가 연결에 실패하면 응답 오류와 구분하고 재시도하지 않는다', async () => {
    const { external, calls } = await setup('openai_compatible', { replies: [new TypeError('Failed to fetch')] });
    expect(await external.ping()).toEqual({ ok: false, reason: 'connection-failed' });
    expect(calls).toHaveLength(1);
  });

  it('외부 서버가 본문 없이 인증을 거절해도 재시도하지 않고 실패로 정산한다', async () => {
    const settle = vi.fn(UNLIMITED.settle);
    const { external, calls } = await setup('openai_compatible', {
      replies: [{ status: 401, text: '' }],
      usage: { reserve: UNLIMITED.reserve, settle },
    });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'auth-failed' });
    expect(calls).toHaveLength(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.any(Object), null, false);
  });

  it('시간 초과는 timeout', async () => {
    const { external } = await setup('openai_compatible', { hang: true, timeoutMs: 30 });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('전송 계층의 시간 초과 오류도 timeout으로 보고 실패 사용량을 정산한다', async () => {
    const timeout = new Error('transport timed out');
    timeout.name = 'TimeoutError';
    const settle = vi.fn(UNLIMITED.settle);
    const { external, calls } = await setup('openai_compatible', {
      replies: [timeout],
      usage: { reserve: UNLIMITED.reserve, settle },
    });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'timeout' });
    expect(calls).toHaveLength(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.any(Object), null, false);
  });

  it('시간 초과가 원인으로 감싸진 오류도 timeout으로 보고 실패 사용량을 정산한다', async () => {
    const timeout = new Error('transport timed out');
    timeout.name = 'TimeoutError';
    const wrapped = new Error('request failed', { cause: timeout });
    const settle = vi.fn(UNLIMITED.settle);
    const { external, calls } = await setup('openai_compatible', {
      replies: [wrapped],
      usage: { reserve: UNLIMITED.reserve, settle },
    });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'timeout' });
    expect(calls).toHaveLength(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.any(Object), null, false);
  });

  it('연결 시험에서 JSON이 아닌 응답은 성공으로 표시하지 않는다', async () => {
    const settle = vi.fn(UNLIMITED.settle);
    const { external, calls } = await setup('openai_compatible', {
      replies: [{ status: 200, json: chatCompletion('not json') }],
      usage: { reserve: UNLIMITED.reserve, settle },
    });
    expect(await external.ping()).toEqual({ ok: false, reason: 'invalid-output' });
    expect(calls).toHaveLength(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.any(Object), expect.any(Object), true);
  });

  it.each(['{"ok":false}', '{"other":true}'])(
    '연결 시험의 성공 표시가 아닌 JSON %s는 실패로 처리한다',
    async (content) => {
      const { external, calls } = await setup('openai_compatible', {
        replies: [{ status: 200, json: chatCompletion(content) }],
      });
      expect(await external.ping()).toEqual({ ok: false, reason: 'invalid-output' });
      expect(calls).toHaveLength(1);
    },
  );

  it('연결 시험에서 null 응답은 형식 오류로 처리하고 사용량을 한 번만 정산한다', async () => {
    const settle = vi.fn(UNLIMITED.settle);
    const { external, calls } = await setup('openai_compatible', {
      replies: [{ status: 200, json: chatCompletion('null') }],
      usage: { reserve: UNLIMITED.reserve, settle },
    });
    expect(await external.ping()).toEqual({ ok: false, reason: 'invalid-output' });
    expect(calls).toHaveLength(1);
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.any(Object), expect.any(Object), true);
  });

  it('SDK에 넣는 fetch는 다른 출처로 보내지 않는다', async () => {
    const base = vi.fn(async () => new Response('{}'));
    const guarded = secureFetch('https://api.openai.com', base);
    await expect(guarded('https://evil.example/v1/responses', {})).rejects.toMatchObject({
      name: 'OriginMismatchError',
    });
    expect(base).not.toHaveBeenCalled();
    await guarded('https://api.openai.com/v1/responses', {});
    expect(base).toHaveBeenCalledWith(
      'https://api.openai.com/v1/responses',
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it('fetch 오류 문구에 키·주소가 있어도 결과·오류·콘솔에 나오지 않는다(llm-run까지)', async () => {
    const leak = new Error(`request to ${BASE}/chat/completions?key=${KEY} failed with ${KEY}`);
    const { external } = await setup('openai_compatible', { replies: [leak, leak, leak] });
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

  it('형식 실패는 래퍼가 최대 3번까지만 부른다(SDK 재시도 0, 과금 보호)', async () => {
    const bad = { status: 200, json: chatCompletion('not json') };
    const { external, calls } = await setup('openai_compatible', { replies: [bad, bad, bad, bad] });
    const client = createLlmClient({ providers: { external } });
    expect(await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input: { text: '본문' } })).toEqual({
      ok: false,
      reason: 'invalid-output',
    });
    expect(calls).toHaveLength(3);
  });
});

describe('사용 한도(6.6b, 11.10)', () => {
  const OK = (content = '{"title":"제목","authors":[]}', usage?: Record<string, unknown>) => ({
    status: 200,
    json: { ...chatCompletion(content), ...(usage ? { usage } : {}) },
  });
  const gate = (calls: number) => {
    const ledger = createUsageLedger(new IDBFactory(), IDBKeyRange);
    const settings: UsageSettings = {
      ...DEFAULT_USAGE_SETTINGS,
      limits: { ...DEFAULT_USAGE_SETTINGS.limits, calls: { hour: calls, day: 300 } },
    };
    return { ledger, usage: createUsageGate({ ledger, settings: async () => settings }) };
  };

  it('한도에 닿으면 보내지 않는다(fetch 0번), 이유는 quota. 연결 시험도 센다', async () => {
    const { usage, ledger } = gate(1);
    const { external, fetch } = await setup('openai_compatible', { usage, replies: [OK()] });
    expect(await external.ping()).toEqual({ ok: false, reason: 'invalid-output' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await ledger.since(0)).map((row) => row.task)).toEqual(['ping']);
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'quota' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('실제 사용량(캐시 포함)으로 정산하고 작업 이름·제공자·모델을 남긴다(글은 남기지 않는다)', async () => {
    const { usage, ledger } = gate(10);
    const { external } = await setup('openai_compatible', {
      usage,
      replies: [
        OK(undefined, {
          prompt_tokens: 1200,
          completion_tokens: 80,
          total_tokens: 1280,
          prompt_tokens_details: { cached_tokens: 200 },
        }),
      ],
    });
    await external.generate({ ...REQUEST, task: 'pdf-bib' });
    const [row] = await ledger.since(0);
    expect(row).toMatchObject({
      provider: 'openai_compatible',
      model: 'test-model',
      task: 'pdf-bib',
      input: 1000,
      cacheRead: 200,
      output: 80,
      state: 'done',
      estimated: false,
      ok: true,
    });
    expect(JSON.stringify(row)).not.toContain(REQUEST.prompt);
  });

  it('실패한 호출도 호출 수에 센다(사용량을 모르면 어림)', async () => {
    const { usage, ledger } = gate(1);
    const { external, fetch } = await setup('openai_compatible', { usage, replies: [{ status: 500, text: '{}' }] });
    await expect(external.generate(REQUEST)).rejects.toBeTruthy();
    expect(await ledger.since(0)).toEqual([expect.objectContaining({ ok: false, estimated: true, output: 0 })]);
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'quota' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('동시에 들어온 호출 중 한도만큼만 보낸다', async () => {
    const { usage } = gate(1);
    const { external, fetch } = await setup('openai_compatible', { usage, replies: [OK(), OK()] });
    const results = await Promise.allSettled([external.generate(REQUEST), external.generate(REQUEST)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('기록을 못 적으면 보내지 않는다. 이미 멈춘 호출은 예약하지 않는다', async () => {
    const { usage, ledger } = gate(10);
    const add = ledger.add;
    ledger.add = async () => Promise.reject(new Error('disk'));
    const { external, fetch } = await setup('openai_compatible', { usage, replies: [OK()] });
    await expect(external.generate(REQUEST)).rejects.toMatchObject({ reason: 'error' });
    expect(fetch).not.toHaveBeenCalled();
    ledger.add = add;
    const controller = new AbortController();
    controller.abort();
    await expect(external.generate(REQUEST, controller.signal)).rejects.toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    expect(await ledger.since(0)).toEqual([]);
  });

  it('래퍼: quota는 다시 부르지 않고 내장 모델로 넘기지 않는다(상태는 쓸 수 있음 그대로)', async () => {
    const { usage } = gate(1);
    const { external } = await setup('openai_compatible', { usage, replies: [OK('not json'), OK()] });
    const builtin = {
      id: 'chrome-builtin' as const,
      kind: 'builtin' as const,
      status: async () => ({ available: true, capabilities: { vision: false, maxInputTokens: 10_000 } }),
      countTokens: async () => 1,
      generate: vi.fn(async () => '{"title":"내장","authors":[]}'),
    };
    const client = createLlmClient({ providers: { builtin, external }, preferExternal: () => true });
    expect(await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input: { text: '본문' } })).toEqual({
      ok: false,
      reason: 'quota',
    });
    expect(builtin.generate).not.toHaveBeenCalled();
    expect((await external.status()).available).toBe(true);
  });
});
