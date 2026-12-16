// 5.2(PLAN.md 11.4): 크롬 내장 모델 제공자. Prompt API(LanguageModel)를 흉내 내어 상태 대응, 세션 수명, 오류 대응을 본다.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createLlmClient } from '../client';
import {
  createChromeBuiltinProvider,
  DEFAULT_CONTEXT_WINDOW,
  type LanguageModelApi,
  type LanguageModelAvailability,
  type LanguageModelSession,
} from './chrome-builtin';

interface FakeOptions {
  availability?: LanguageModelAvailability;
  imageAvailability?: LanguageModelAvailability;
  contextWindow?: number;
  contextUsage?: number;
  measure?: number;
  reply?: string | Error;
  createError?: Error;
}

function fakeLanguageModel(options: FakeOptions = {}) {
  const log = { created: [] as object[], destroyed: 0, prompts: [] as { input: unknown; options: unknown }[] };
  const api: LanguageModelApi = {
    async availability(opts?: { expectedInputs?: { type: string }[] }) {
      const wantsImage = opts?.expectedInputs?.some((input) => input.type === 'image');
      return (wantsImage ? options.imageAvailability : undefined) ?? options.availability ?? 'available';
    },
    async create(opts?: object) {
      if (options.createError) throw options.createError;
      log.created.push(opts ?? {});
      const session: LanguageModelSession = {
        contextWindow: options.contextWindow ?? 9216,
        contextUsage: options.contextUsage ?? 0,
        async measureContextUsage() {
          return options.measure ?? 10;
        },
        async prompt(input, promptOptions) {
          log.prompts.push({ input, options: promptOptions });
          if (options.reply instanceof Error) throw options.reply;
          return options.reply ?? '{"title":"Roman Concrete"}';
        },
        destroy() {
          log.destroyed += 1;
        },
      };
      return session;
    },
  };
  return { api, log };
}
const domError = (name: string) => new DOMException('model error', name);
const request = { system: 'Return the title.', prompt: 'page', jsonSchema: { type: 'object' } };

describe('createChromeBuiltinProvider: status', () => {
  it('창 크기나 이미지 지원 여부를 확인하지 못해도 기본 한도로 상태를 반환한다', async () => {
    const { api } = fakeLanguageModel({ createError: new Error('session unavailable') });
    const original = api.availability;
    api.availability = async (options?: object) => {
      if (options && 'expectedInputs' in options) throw new Error('image query failed');
      return original(options);
    };
    expect(await createChromeBuiltinProvider(() => api).status()).toEqual({
      available: true,
      capabilities: { vision: false, maxInputTokens: DEFAULT_CONTEXT_WINDOW },
    });
  });

  it('LanguageModel이 없으면 unsupported', async () => {
    const provider = createChromeBuiltinProvider(() => undefined);
    expect(await provider.status()).toEqual({
      available: false,
      reason: 'unsupported',
      capabilities: { vision: false, maxInputTokens: DEFAULT_CONTEXT_WINDOW },
    });
  });

  it.each([
    ['unavailable', 'unsupported'],
    ['downloadable', 'needs-download'],
    ['downloading', 'downloading'],
  ] as const)('availability %s → %s(세션을 만들지 않는다)', async (state, reason) => {
    const { api, log } = fakeLanguageModel({ availability: state });
    expect(await createChromeBuiltinProvider(() => api).status()).toMatchObject({ available: false, reason });
    expect(log.created).toHaveLength(0);
  });

  it('쓸 수 있으면 실제 창 크기를 한 번 읽어 입력 한도로 쓰고, 이미지 입력 가능 여부를 본다', async () => {
    const { api, log } = fakeLanguageModel({ contextWindow: 6000, imageAvailability: 'downloadable' });
    const provider = createChromeBuiltinProvider(() => api);
    expect(await provider.status()).toEqual({ available: true, capabilities: { vision: false, maxInputTokens: 6000 } });
    expect(await provider.status()).toEqual({ available: true, capabilities: { vision: false, maxInputTokens: 6000 } });
    expect(log.created).toHaveLength(1);
    expect(log.destroyed).toBe(1);
    const seeing = fakeLanguageModel({ imageAvailability: 'available' });
    expect((await createChromeBuiltinProvider(() => seeing.api).status()).capabilities.vision).toBe(true);
  });

  it('모델이 유효하지 않은 창 크기를 보고하면 기본 한도를 쓰고 다음 확인에서 다시 읽는다', async () => {
    const options: FakeOptions = { contextWindow: 0 };
    const { api, log } = fakeLanguageModel(options);
    const provider = createChromeBuiltinProvider(() => api);
    expect((await provider.status()).capabilities.maxInputTokens).toBe(DEFAULT_CONTEXT_WINDOW);
    options.contextWindow = 8192;
    expect((await provider.status()).capabilities.maxInputTokens).toBe(8192);
    expect(log.created).toHaveLength(2);
    expect(log.destroyed).toBe(2);
  });
});

describe('createChromeBuiltinProvider: generate', () => {
  it('모델이 없거나 세션 생성에 실패하면 원인을 보존한다', async () => {
    await expect(createChromeBuiltinProvider(() => undefined).generate(request)).rejects.toMatchObject({
      reason: 'unsupported',
    });
    const error = new Error('session failed');
    const { api } = fakeLanguageModel({ createError: error });
    await expect(createChromeBuiltinProvider(() => api).generate(request)).rejects.toBe(error);
  });

  it('중단 신호를 모델 요청에 전달하고 세션을 해제한다', async () => {
    const { api, log } = fakeLanguageModel();
    const controller = new AbortController();
    await createChromeBuiltinProvider(() => api).generate(request, controller.signal);
    expect(log.prompts[0]?.options).toMatchObject({ signal: controller.signal });
    expect(log.destroyed).toBe(1);
  });

  it('토큰 측정 API가 없으면 글자 수로 어림한다', async () => {
    const { api } = fakeLanguageModel();
    const create = api.create;
    api.create = async (opts) => {
      const session = await create(opts);
      delete session.measureContextUsage;
      return session;
    };
    expect(await createChromeBuiltinProvider(() => api).countTokens('sys', 'prompt')).toBe(5);
  });

  it('작업마다 세션을 만들어 시스템 프롬프트를 넣고, JSON 스키마를 제약으로 주고, 끝나면 해제한다(언어는 선언하지 않는다)', async () => {
    const { api, log } = fakeLanguageModel();
    const text = await createChromeBuiltinProvider(() => api).generate(request);
    expect(text).toBe('{"title":"Roman Concrete"}');
    expect(log.created[0]).toEqual({ initialPrompts: [{ role: 'system', content: 'Return the title.' }] });
    expect(log.prompts[0]).toEqual({ input: 'page', options: { responseConstraint: { type: 'object' } } });
    expect(log.destroyed).toBe(1);
  });

  it('내려받기 전·내려받는 중이면 세션을 만들지 않고 그 이유로 실패한다(내려받기를 시작하지 않는다)', async () => {
    for (const [state, reason] of [
      ['downloadable', 'needs-download'],
      ['downloading', 'downloading'],
    ] as const) {
      const { api, log } = fakeLanguageModel({ availability: state });
      await expect(createChromeBuiltinProvider(() => api).generate(request)).rejects.toMatchObject({ reason });
      expect(log.created).toHaveLength(0);
    }
  });

  it('NotSupportedError → unsupported-language, QuotaExceededError → too-long, 실패해도 세션을 해제한다', async () => {
    const notSupported = fakeLanguageModel({ reply: domError('NotSupportedError') });
    await expect(createChromeBuiltinProvider(() => notSupported.api).generate(request)).rejects.toMatchObject({
      reason: 'unsupported-language',
    });
    expect(notSupported.log.destroyed).toBe(1);
    const quota = fakeLanguageModel({ reply: domError('QuotaExceededError') });
    await expect(createChromeBuiltinProvider(() => quota.api).generate(request)).rejects.toMatchObject({
      reason: 'too-long',
    });
    const createFails = fakeLanguageModel({ createError: domError('NotSupportedError') });
    await expect(createChromeBuiltinProvider(() => createFails.api).generate(request)).rejects.toMatchObject({
      reason: 'unsupported-language',
    });
  });

  it('이미지는 이미지 입력을 선언하고 Blob으로 메시지에 넣는다', async () => {
    const { api, log } = fakeLanguageModel({ imageAvailability: 'available' });
    await createChromeBuiltinProvider(() => api).generate({
      ...request,
      images: [{ mediaType: 'image/png', base64: btoa('png') }],
    });
    expect(log.created[0]).toMatchObject({ expectedInputs: [{ type: 'text' }, { type: 'image' }] });
    const input = log.prompts[0]?.input as { role: string; content: { type: string; value: unknown }[] }[];
    expect(input[0]?.content[0]).toEqual({ type: 'text', value: 'page' });
    const blob = input[0]?.content[1]?.value as Blob;
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    expect(await blob.text()).toBe('png');
  });

  it('5.2b: 한국어 처리를 켠 동안(지금 값) 한국어 입력도 그대로 모델에 보낸다(언어 선언 없이)', async () => {
    const { api, log } = fakeLanguageModel();
    await createChromeBuiltinProvider(() => api).generate({
      ...request,
      prompt: '백제 한성기 몽촌토성의 축조 목적과 기능 김영희',
    });
    expect(log.prompts[0]?.input).toBe('백제 한성기 몽촌토성의 축조 목적과 기능 김영희');
    expect(log.created[0]).not.toHaveProperty('expectedInputs');
  });

  it('입력 토큰은 세션이 쓴 시스템 프롬프트 + 사용자 프롬프트', async () => {
    const { api } = fakeLanguageModel({ contextUsage: 30, measure: 12 });
    expect(await createChromeBuiltinProvider(() => api).countTokens('sys', 'prompt')).toBe(42);
  });
});

describe('LlmClient와 함께', () => {
  const Title = z.object({ title: z.string() });
  const req = { task: 't', trigger: 'user' as const, schema: Title, system: 'Return the title.', prompt: 'page' };

  it('내장 모델로 값을 얻는다', async () => {
    const { api } = fakeLanguageModel();
    const client = createLlmClient({ providers: { builtin: createChromeBuiltinProvider(() => api) } });
    expect(await client.status()).toMatchObject({ available: true, provider: 'chrome-builtin' });
    expect(await client.generateObject(req)).toEqual({
      ok: true,
      value: { title: 'Roman Concrete' },
      provider: 'chrome-builtin',
    });
  });

  it('모델이 넘쳤다고 하면 too-long, 내려받기 전이면 needs-download', async () => {
    const quota = fakeLanguageModel({ reply: domError('QuotaExceededError') });
    expect(
      await createLlmClient({ providers: { builtin: createChromeBuiltinProvider(() => quota.api) } }).generateObject(
        req,
      ),
    ).toEqual({
      ok: false,
      reason: 'too-long',
    });
    const download = fakeLanguageModel({ availability: 'downloadable' });
    expect(
      await createLlmClient({ providers: { builtin: createChromeBuiltinProvider(() => download.api) } }).generateObject(
        req,
      ),
    ).toEqual({
      ok: false,
      reason: 'needs-download',
    });
  });

  it('입력이 실제 창보다 크면 부르지 않는다', async () => {
    const { api, log } = fakeLanguageModel({ contextWindow: 100, contextUsage: 20, measure: 90 });
    expect(
      await createLlmClient({ providers: { builtin: createChromeBuiltinProvider(() => api) } }).generateObject(req),
    ).toEqual({
      ok: false,
      reason: 'too-long',
    });
    expect(log.prompts).toHaveLength(0);
  });
});

it('토큰 사용량을 제공하지 않는 모델은 측정값만 사용하고 세션을 해제한다', async () => {
  const { api, log } = fakeLanguageModel({ measure: 12 });
  const create = api.create;
  api.create = async (options) => {
    const session = await create(options);
    return { ...session, contextUsage: undefined };
  };
  expect(await createChromeBuiltinProvider(() => api).countTokens('sys', 'prompt')).toBe(12);
  expect(log.destroyed).toBe(1);
});

it('알 수 없는 모델 상태는 일반 오류로 처리하고 세션을 생성하지 않는다', async () => {
  const { api, log } = fakeLanguageModel();
  api.availability = async () => 'unexpected' as LanguageModelAvailability;
  await expect(createChromeBuiltinProvider(() => api).generate(request)).rejects.toMatchObject({ reason: 'error' });
  expect(log.created).toHaveLength(0);
});

it('모델이 Error 이외의 값을 던져도 원인을 전달하고 세션을 해제한다', async () => {
  const { api, log } = fakeLanguageModel();
  const create = api.create;
  api.create = async (options) => ({
    ...(await create(options)),
    async prompt() {
      throw 'model failure';
    },
  });
  await expect(createChromeBuiltinProvider(() => api).generate(request)).rejects.toBe('model failure');
  expect(log.destroyed).toBe(1);
});
