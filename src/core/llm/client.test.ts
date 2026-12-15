// 5.1(PLAN.md 11.3): LLM 래퍼. 제공자 고르기(표), 출력 검증, 형식 실패 재시도 횟수, 실패 이유.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { chooseProvider, createLlmClient, MAX_CALLS, type LlmRequest } from './client';
import { SYSTEM_GUARD } from './prompt';
import { LlmProviderError } from './provider';
import { fakeProvider, unsupportedLanguage } from '../../../tests/helpers/fake-llm';

const Bib = z.object({ title: z.string(), year: z.string().optional() });
const request = (over: Partial<LlmRequest<z.infer<typeof Bib>>> = {}): LlmRequest<z.infer<typeof Bib>> => ({
  task: 'test',
  trigger: 'user',
  schema: Bib,
  system: 'Extract the bibliography.',
  prompt: 'page text',
  ...over,
});
const candidate = (kind: 'builtin' | 'external', available: boolean, reason?: 'locked' | 'needs-download') => {
  const provider = fakeProvider({ kind, available, ...(reason ? { reason } : {}) });
  return {
    provider,
    status: { available, ...(reason ? { reason } : {}), capabilities: { vision: false, maxInputTokens: 10 } },
  };
};

describe('chooseProvider(11.3 규칙)', () => {
  const B = candidate('builtin', true);
  const Bdown = candidate('builtin', false, 'needs-download');
  const E = candidate('external', true);
  const Elocked = candidate('external', false, 'locked');
  // [설명, 요청, 내장, 외부, 외부 자동 보강, 기대: 먼저 쓸 쪽 또는 실패 이유, 내장이 한국어를 거부할 때 넘길 쪽(없으면 null)]
  type Row = [
    string,
    Parameters<typeof chooseProvider>[0],
    typeof B | undefined,
    typeof E | undefined,
    boolean,
    string,
    string | null,
  ];
  const cases: Row[] = [
    ['사용자 실행: 내장 우선, 지원하지 않는 언어만 외부로', { trigger: 'user' }, B, E, false, 'builtin', 'external'],
    ['사용자 실행: 외부가 잠겼으면 내장', { trigger: 'user' }, B, Elocked, false, 'builtin', null],
    ['사용자 실행: 외부가 없으면 내장', { trigger: 'user' }, B, undefined, false, 'builtin', null],
    [
      '사용자 실행: 둘 다 없으면 not-configured',
      { trigger: 'user' },
      undefined,
      undefined,
      false,
      'not-configured',
      null,
    ],
    [
      '사용자 실행: 내장 내려받기 전이고 외부 없음 → needs-download',
      { trigger: 'user' },
      Bdown,
      undefined,
      false,
      'needs-download',
      null,
    ],
    ['사용자 실행: 내장 내려받기 전이면 외부', { trigger: 'user' }, Bdown, E, false, 'external', null],
    [
      '자동 실행: 외부가 있어도 내장, 한국어 거부 때도 외부로 넘기지 않음',
      { trigger: 'auto' },
      B,
      E,
      false,
      'builtin',
      null,
    ],
    [
      '자동 실행: 내장이 없으면 실패(외부를 부르지 않는다)',
      { trigger: 'auto' },
      Bdown,
      E,
      false,
      'needs-download',
      null,
    ],
    ['자동 실행 + 자동 보강: 내장이 먼저, 한국어 거부 때 외부', { trigger: 'auto' }, B, E, true, 'builtin', 'external'],
    ['자동 실행 + 자동 보강: 내장이 없으면 외부', { trigger: 'auto' }, Bdown, E, true, 'external', null],
    ['외부로 다시 시도: 외부', { trigger: 'user', prefer: 'external' }, B, E, false, 'external', null],
    [
      '외부로 다시 시도: 외부가 없으면 not-configured',
      { trigger: 'user', prefer: 'external' },
      B,
      undefined,
      false,
      'not-configured',
      null,
    ],
    ['외부로 다시 시도: 잠겼으면 locked', { trigger: 'user', prefer: 'external' }, B, Elocked, false, 'locked', null],
  ];
  it.each(cases)('%s', (_name, req, builtin, external, autoExternal, expected, fallback) => {
    const choice = chooseProvider(req, builtin, external, autoExternal);
    if (choice.ok) {
      expect(choice.primary.provider.kind).toBe(expected);
      expect(choice.onUnsupportedLanguage?.provider.kind ?? null).toBe(fallback);
    } else {
      expect(choice.reason).toBe(expected);
      expect(fallback).toBeNull();
    }
  });

  it('이미지를 처리할 내장 모델이 없고 외부가 잠겼으면 잠금 상태를 반환한다', () => {
    const image = { mediaType: 'image/png' as const, base64: 'AAAA' };
    expect(chooseProvider({ trigger: 'user', images: [image] }, B, Elocked, false)).toEqual({
      ok: false,
      reason: 'locked',
    });
    expect(chooseProvider({ trigger: 'auto', images: [image] }, B, Elocked, false)).toEqual({
      ok: false,
      reason: 'no-vision',
    });
  });

  it('명시한 제공자가 없거나 실패 이유가 없으면 안전한 기본 이유를 사용한다', () => {
    const unavailable = candidate('builtin', false);
    const remote = candidate('external', false);
    const image = { mediaType: 'image/png' as const, base64: 'AAAA' };
    expect(chooseProvider({ trigger: 'user', prefer: 'builtin' }, undefined, E, false)).toEqual({
      ok: false,
      reason: 'unsupported',
    });
    expect(chooseProvider({ trigger: 'user', prefer: 'external' }, B, remote, false)).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    expect(chooseProvider({ trigger: 'user', images: [image] }, B, remote, false)).toEqual({
      ok: false,
      reason: 'unsupported',
    });
    expect(chooseProvider({ trigger: 'user' }, unavailable, undefined, false)).toEqual({
      ok: false,
      reason: 'unsupported',
    });
  });
});

describe('createLlmClient', () => {
  it('토큰 계산 중 취소되면 생성 요청을 보내지 않는다', async () => {
    const builtin = fakeProvider();
    const controller = new AbortController();
    builtin.countTokens = async () => {
      controller.abort();
      return 1;
    };
    expect(
      await createLlmClient({ providers: { builtin } }).generateObject(request({ signal: controller.signal })),
    ).toEqual({
      ok: false,
      reason: 'aborted',
    });
    expect(builtin.calls).toHaveLength(0);
  });

  it('토큰 계산의 제공자 오류를 사용자에게 전달한다', async () => {
    const builtin = fakeProvider();
    builtin.countTokens = async () => {
      throw new LlmProviderError('too-long');
    };
    expect(await createLlmClient({ providers: { builtin } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'too-long',
    });
    expect(builtin.calls).toHaveLength(0);
  });

  it('자동 실행은 외부 우선 요청이어도 전송 동의가 없으면 외부를 부르지 않는다', async () => {
    const external = fakeProvider({ kind: 'external', replies: ['{"title":"외부"}'] });
    const client = createLlmClient({ providers: { external } });
    expect(await client.generateObject(request({ trigger: 'auto', prefer: 'external' }))).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    expect(external.calls).toHaveLength(0);
  });

  it('이미지 요청에서 지정된 내장 모델이 이미지를 지원하지 않으면 보내지 않는다', async () => {
    const builtin = fakeProvider({ vision: false });
    const client = createLlmClient({ providers: { builtin } });
    const images = [{ mediaType: 'image/png' as const, base64: 'AAAA' }];
    expect(await client.generateObject(request({ prefer: 'builtin', images }))).toEqual({
      ok: false,
      reason: 'no-vision',
    });
    expect(builtin.calls).toHaveLength(0);
  });

  it('토큰 계산이 중단되면 호출 없이 중단으로 반환한다', async () => {
    const builtin = fakeProvider();
    builtin.countTokens = async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    };
    expect(await createLlmClient({ providers: { builtin } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'aborted',
    });
    expect(builtin.calls).toHaveLength(0);
  });

  it('재시도 허가를 기다리는 동안 중단되면 두 번째 요청을 보내지 않는다', async () => {
    const builtin = fakeProvider({ replies: ['invalid'] });
    const controller = new AbortController();
    const result = await createLlmClient({ providers: { builtin } }).generateObject(
      request({
        signal: controller.signal,
        takeRetrySlot: async () => {
          controller.abort();
          return true;
        },
      }),
    );
    expect(result).toEqual({ ok: false, reason: 'aborted' });
    expect(builtin.calls).toHaveLength(1);
  });

  it('내장이 언어를 지원하지 않고 외부가 잠겼으면 잠금 해제를 안내한다', async () => {
    const builtin = fakeProvider({ replies: [unsupportedLanguage()] });
    const external = fakeProvider({ kind: 'external', available: false, reason: 'locked' });
    const client = createLlmClient({ providers: { builtin, external } });
    expect(await client.generateObject(request())).toEqual({ ok: false, reason: 'locked' });
    expect(external.calls).toHaveLength(0);
  });
  it('제공자가 없으면 쓸 수 없다(5.1의 출시 상태)', async () => {
    const client = createLlmClient({ providers: {} });
    expect(await client.status()).toEqual({
      available: false,
      externalAvailable: false,
      provider: null,
      reason: 'not-configured',
      capabilities: { vision: false, maxInputTokens: 0 },
    });
    expect(await client.generateObject(request())).toEqual({ ok: false, reason: 'not-configured' });
  });

  it('스키마에 맞는 답을 돌려주고, 시스템 프롬프트에 주입 방지 줄을 붙이고, JSON 스키마를 넘긴다', async () => {
    const builtin = fakeProvider({ replies: ['{"title":"Roman Concrete","year":"2021"}'] });
    const result = await createLlmClient({ providers: { builtin } }).generateObject(request());
    expect(result).toEqual({ ok: true, value: { title: 'Roman Concrete', year: '2021' }, provider: 'chrome-builtin' });
    expect(builtin.calls[0]?.system.endsWith(SYSTEM_GUARD)).toBe(true);
    expect(builtin.calls[0]?.system.startsWith('Extract the bibliography.')).toBe(true);
    expect(builtin.calls[0]?.jsonSchema).toMatchObject({ type: 'object', properties: { title: { type: 'string' } } });
  });

  it('형식 실패만 다시 부른다: 내장은 최대 2회, 외부는 최대 3회', async () => {
    expect(MAX_CALLS).toEqual({ builtin: 2, external: 3 });
    const builtin = fakeProvider({ replies: ['not json', '{"title":1}', '{"title":"x"}'] });
    expect(await createLlmClient({ providers: { builtin } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'invalid-output',
    });
    expect(builtin.calls).toHaveLength(2);

    const external = fakeProvider({
      kind: 'external',
      replies: ['nope', '{"title":2}', '{"title":"ok"}', '{"title":"late"}'],
    });
    expect(await createLlmClient({ providers: { external } }).generateObject(request())).toEqual({
      ok: true,
      value: { title: 'ok' },
      provider: 'openai',
    });
    expect(external.calls).toHaveLength(3);

    const always = fakeProvider({ kind: 'external', replies: ['nope'] });
    expect(await createLlmClient({ providers: { external: always } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'invalid-output',
    });
    expect(always.calls).toHaveLength(3);
  });

  it('제공자 오류는 다시 부르지 않고 이유를 돌려준다(던지지 않는다)', async () => {
    const throwing = fakeProvider({ replies: [new Error('boom')] });
    expect(await createLlmClient({ providers: { builtin: throwing } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(throwing.calls).toHaveLength(1);
    const locked = fakeProvider({ kind: 'external', replies: [new LlmProviderError('locked')] });
    expect(await createLlmClient({ providers: { external: locked } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'locked',
    });
  });

  it('입력이 한도를 넘으면 부르지 않고 too-long(자르지 않는다)', async () => {
    const builtin = fakeProvider({ maxInputTokens: 100, tokens: 101 });
    expect(await createLlmClient({ providers: { builtin } }).generateObject(request())).toEqual({
      ok: false,
      reason: 'too-long',
    });
    expect(builtin.calls).toHaveLength(0);
  });

  it.each([
    ['user', true, false, false, 'chrome-builtin'],
    ['user', false, false, false, 'openai'],
    ['user', true, true, false, 'openai'],
    ['auto', true, true, false, 'chrome-builtin'],
    ['auto', false, true, false, 'no-vision'],
    ['auto', false, false, true, 'openai'],
  ] as const)('이미지 선택 %s vision=%s 외부 우선=%s 자동 허용=%s', async (trigger, vision, prefer, auto, expected) => {
    const replies = ['{"title":"test"}'];
    const builtin = fakeProvider({ vision, replies });
    const external = fakeProvider({ kind: 'external', vision: true, replies });
    const client = createLlmClient({
      providers: { builtin, external },
      preferExternal: () => prefer,
      autoExternal: () => auto,
    });
    const result = await client.generateObject(
      request({ trigger, images: [{ mediaType: 'image/png', base64: 'AAAA' }] }),
    );
    expect(result.ok ? result.provider : result.reason).toBe(expected);
    expect(external.calls).toHaveLength(expected === 'openai' ? 1 : 0);
  });

  it('내장 모델로 계속하면 외부 우선이나 언어 오류가 있어도 페이지를 전송하지 않는다', async () => {
    const builtin = fakeProvider({ replies: [new LlmProviderError('unsupported-language')] });
    const external = fakeProvider({ kind: 'external' });
    const client = createLlmClient({ providers: { builtin, external }, preferExternal: () => true });
    expect(await client.generateObject(request({ prefer: 'builtin' }))).toEqual({
      ok: false,
      reason: 'unsupported-language',
    });
    expect(external.calls).toHaveLength(0);
  });

  it('이미지는 vision이 있을 때만: 없으면 버리지 않고 no-vision', async () => {
    const images = [{ mediaType: 'image/png', base64: 'AAAA' }];
    const blind = fakeProvider({ vision: false });
    expect(await createLlmClient({ providers: { builtin: blind } }).generateObject(request({ images }))).toEqual({
      ok: false,
      reason: 'no-vision',
    });
    expect(blind.calls).toHaveLength(0);
    const seeing = fakeProvider({ vision: true, replies: ['{"title":"t"}'] });
    expect((await createLlmClient({ providers: { builtin: seeing } }).generateObject(request({ images }))).ok).toBe(
      true,
    );
    expect(seeing.calls[0]?.images).toEqual(images);
  });

  it('중단하면 aborted(부르기 전·도중 모두)', async () => {
    const before = new AbortController();
    before.abort();
    const builtin = fakeProvider({ replies: ['{"title":"t"}'] });
    expect(
      await createLlmClient({ providers: { builtin } }).generateObject(request({ signal: before.signal })),
    ).toEqual({ ok: false, reason: 'aborted' });
    expect(builtin.calls).toHaveLength(0);
    const during = new AbortController();
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const slow = fakeProvider({ replies: [abortError] });
    expect(
      await createLlmClient({ providers: { builtin: slow } }).generateObject(request({ signal: during.signal })),
    ).toEqual({ ok: false, reason: 'aborted' });
  });

  it('외부 우선은 상태와 수동 실행에 반영하고 자동 실행은 전송 동의를 별도로 확인한다', async () => {
    const builtin = fakeProvider({ replies: ['{"title":"내장"}'] });
    const external = fakeProvider({ kind: 'external', replies: ['{"title":"외부"}'] });
    let allow = false;
    const client = createLlmClient({
      providers: { builtin, external },
      preferExternal: () => true,
      autoExternal: () => allow,
    });
    expect(await client.status()).toMatchObject({ provider: 'openai' });
    expect(await client.generateObject(request())).toMatchObject({ provider: 'openai' });
    expect(await client.generateObject(request({ trigger: 'auto' }))).toMatchObject({ provider: 'chrome-builtin' });
    allow = true;
    expect(await client.generateObject(request({ trigger: 'auto' }))).toMatchObject({ provider: 'openai' });
    expect(external.calls).toHaveLength(2);
  });
  it('수동 요청도 내장 우선이며 잘못된 답을 외부에 보내지 않는다', async () => {
    const builtin = fakeProvider({ replies: ['{"title":"내장"}', 'bad', 'bad'] });
    const external = fakeProvider({ kind: 'external', replies: ['{"title":"외부"}'] });
    const client = createLlmClient({ providers: { builtin, external } });
    expect(await client.status()).toMatchObject({ provider: 'chrome-builtin', externalAvailable: true });
    expect(await client.generateObject(request())).toMatchObject({ ok: true, provider: 'chrome-builtin' });
    expect(await client.generateObject(request())).toEqual({ ok: false, reason: 'invalid-output' });
    expect(external.calls).toHaveLength(0);
    expect(await client.generateObject(request({ prefer: 'external' }))).toMatchObject({
      ok: true,
      provider: 'openai',
    });
  });
  it('내장이 한국어를 거부하면 사용자 실행은 외부로 넘긴다, 자동 실행은 넘기지 않는다', async () => {
    const builtin = fakeProvider({ replies: [unsupportedLanguage()] });
    const external = fakeProvider({ kind: 'external', available: true, replies: ['{"title":"외부"}'] });
    const manual = createLlmClient({ providers: { builtin, external } });
    expect(await manual.generateObject(request())).toMatchObject({ ok: true, provider: 'openai' });
    expect(builtin.calls).toHaveLength(1);
    expect(external.calls).toHaveLength(1);
    builtin.calls.length = 0;

    const autoWithBoost = createLlmClient({ providers: { builtin, external }, autoExternal: () => true });
    expect(await autoWithBoost.generateObject(request({ trigger: 'auto' }))).toEqual({
      ok: true,
      value: { title: '외부' },
      provider: 'openai',
    });
    expect(builtin.calls).toHaveLength(1);

    const builtin2 = fakeProvider({ replies: [unsupportedLanguage()] });
    const external2 = fakeProvider({ kind: 'external', replies: ['{"title":"외부"}'] });
    const autoOnly = createLlmClient({ providers: { builtin: builtin2, external: external2 } });
    expect(await autoOnly.generateObject(request({ trigger: 'auto' }))).toEqual({
      ok: false,
      reason: 'unsupported-language',
    });
    expect(external2.calls).toHaveLength(0);
  });

  it('상태 확인이 던지면 그 제공자를 error로 본다', async () => {
    const broken = { ...fakeProvider(), status: async () => Promise.reject(new Error('x')) };
    expect(await createLlmClient({ providers: { builtin: broken } }).status()).toMatchObject({
      available: false,
      reason: 'error',
    });
  });
});

it('사용할 내장 모델이 없고 외부 보관소가 잠겼으면 상태에도 잠금 안내를 보존한다', async () => {
  const builtin = fakeProvider({ available: false, reason: 'needs-download' });
  const external = fakeProvider({ kind: 'external', available: false, reason: 'locked' });
  const client = createLlmClient({ providers: { builtin, external }, preferExternal: () => true });
  expect(await client.status()).toMatchObject({
    available: false,
    provider: null,
    reason: 'locked',
    externalLocked: true,
    preferExternal: true,
  });
});

it('토큰 계산에서 제공자 오류가 발생하면 그 이유를 보존하고 모델을 호출하지 않는다', async () => {
  const builtin = fakeProvider();
  builtin.countTokens = async () => {
    throw new LlmProviderError('too-long');
  };
  expect(await createLlmClient({ providers: { builtin } }).generateObject(request())).toEqual({
    ok: false,
    reason: 'too-long',
  });
  expect(builtin.calls).toHaveLength(0);
});

it('토큰 계산에서 알 수 없는 오류가 발생하면 상세 내용을 숨기고 호출하지 않는다', async () => {
  const builtin = fakeProvider();
  builtin.countTokens = async () => {
    throw new Error('private content');
  };
  expect(await createLlmClient({ providers: { builtin } }).generateObject(request())).toEqual({
    ok: false,
    reason: 'error',
  });
  expect(builtin.calls).toHaveLength(0);
});
