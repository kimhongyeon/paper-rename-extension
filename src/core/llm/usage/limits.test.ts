// 6.6b(PLAN.md 11.10): 외부 LLM 사용 한도의 순수 함수. 창 합산, 막을지, 다시 쓸 수 있는 시각, 설정 검사, 사용량 칸 나누기.
import { describe, expect, it } from 'vitest';
import {
  checkQuota,
  checkUsageSettings,
  DEFAULT_USAGE_SETTINGS,
  estimateCall,
  IMAGE_INPUT_TOKENS,
  OUTPUT_RESERVE,
  parseUsageSettings,
  toUsageSettings,
  splitUsage,
  usageTotals,
  type UsageAmount,
  type UsageEntry,
  type UsageLimitValues,
} from './limits';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const entry = (minutesAgo: number, amount: Partial<UsageEntry> = {}): UsageEntry => ({
  at: NOW - minutesAgo * 60_000,
  provider: 'openai',
  model: 'm',
  task: 't',
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  estimated: false,
  ok: true,
  state: 'done',
  ...amount,
});

const call = (input = 100): UsageAmount => ({ calls: 1, input, output: OUTPUT_RESERVE, cache: 0 });

const only = (patch: Partial<UsageLimitValues>): UsageLimitValues => ({
  calls: { hour: null as unknown as number, day: null as unknown as number },
  input: { hour: null, day: null },
  output: { hour: null, day: null },
  cache: { hour: null, day: null },
  ...patch,
});

describe('usageTotals', () => {
  it('최근 1시간·24시간으로 나눠 합한다(창 밖·앞날은 빼고, 캐시는 읽기+쓰기)', () => {
    const totals = usageTotals(
      [
        entry(10, { input: 100, output: 10, cacheRead: 5, cacheWrite: 1 }),
        entry(60, { input: 1000 }),
        entry(23 * 60, { input: 7 }),
        entry(24 * 60, { input: 999 }),
        entry(-5, { input: 999 }),
      ],
      NOW,
    );
    expect(totals.hour).toEqual({ calls: 1, input: 100, output: 10, cache: 6 });
    expect(totals.day).toEqual({ calls: 3, input: 1107, output: 10, cache: 6 });
  });
});

describe('checkQuota', () => {
  it('한도 안이면 통과(null). 칸을 비우면 제한 없음', () => {
    expect(checkQuota([entry(1)], only({ calls: { hour: 2, day: 10 } }), call(), NOW)).toBeNull();
    expect(checkQuota([entry(1, { input: 10 ** 9 })], only({ calls: { hour: 2, day: 10 } }), call(), NOW)).toBeNull();
  });

  it('호출 수: 한도면 막고, 가장 오래된 줄이 창에서 빠지는 시각을 알린다', () => {
    const entries = [entry(50), entry(20)];
    expect(checkQuota(entries, only({ calls: { hour: 2, day: 10 } }), call(), NOW)).toEqual({
      metric: 'calls',
      window: 'hour',
      limit: 2,
      used: 2,
      retryAt: NOW - 50 * 60_000 + HOUR,
    });
  });

  it('줄 하나가 빠져도 모자라면 충분히 빠지는 시각까지 기다린다(이번 호출의 양까지 넣어)', () => {
    const entries = [entry(50, { input: 400 }), entry(40, { input: 400 }), entry(30, { input: 400 })];
    // 한도 1000, 이번 600: 1200 → 800(50분 전 빠짐)도 넘음 → 400(40분 전 빠짐)이면 통과
    const block = checkQuota(entries, only({ input: { hour: 1000, day: null } }), call(600), NOW);
    expect(block).toMatchObject({ metric: 'input', window: 'hour', retryAt: NOW - 40 * 60_000 + HOUR });
  });

  it('출력은 호출당 상한만큼 미리 잡는다(넘지 않게)', () => {
    const limits = only({ output: { hour: OUTPUT_RESERVE * 2, day: null } });
    expect(checkQuota([entry(5, { output: OUTPUT_RESERVE })], limits, call(), NOW)).toBeNull();
    expect(checkQuota([entry(5, { output: OUTPUT_RESERVE + 1 })], limits, call(), NOW)).toMatchObject({
      metric: 'output',
    });
  });

  it('캐시는 이번에 더하는 것이 없어도 이미 한도면 막는다', () => {
    const limits = only({ cache: { hour: 100, day: null } });
    expect(checkQuota([entry(5, { cacheRead: 99 })], limits, call(), NOW)).toBeNull();
    expect(checkQuota([entry(5, { cacheRead: 60, cacheWrite: 40 })], limits, call(), NOW)).toMatchObject({
      metric: 'cache',
      retryAt: NOW - 5 * 60_000 + HOUR,
    });
  });

  it('여러 칸이 막히면 모두 풀리는 가장 늦은 시각', () => {
    const entries = [entry(50), entry(23 * 60)];
    const block = checkQuota(entries, only({ calls: { hour: 1, day: 2 } }), call(), NOW);
    expect(block).toMatchObject({ metric: 'calls', window: 'day', retryAt: NOW - 23 * 60 * 60_000 + 24 * HOUR });
  });

  it('이번 호출 혼자 한도보다 크면 다시 쓸 시각이 없다(null)', () => {
    const block = checkQuota([], only({ input: { hour: 1000, day: null } }), call(5000), NOW);
    expect(block).toMatchObject({ metric: 'input', retryAt: null });
  });

  it('예약 줄(정산 전)도 센다', () => {
    const block = checkQuota(
      [entry(1, { state: 'reserved', input: 900 })],
      only({ input: { hour: 1000, day: null } }),
      call(200),
      NOW,
    );
    expect(block).toMatchObject({ metric: 'input' });
  });

  it('기본 한도: 하루 300번째까지 통과, 301번째는 막는다', () => {
    const entries = Array.from({ length: 299 }, (_, i) => entry(61 + i));
    expect(checkQuota(entries, DEFAULT_USAGE_SETTINGS.limits, call(), NOW)).toBeNull();
    expect(checkQuota([...entries, entry(62)], DEFAULT_USAGE_SETTINGS.limits, call(), NOW)).toMatchObject({
      metric: 'calls',
      window: 'day',
    });
  });
});

describe('estimateCall', () => {
  it('글자 수/2 + 이미지는 장마다 고정값(base64 길이로 세지 않는다)', () => {
    expect(estimateCall('ab', 'cdef', 0)).toEqual({ calls: 1, input: 3, output: OUTPUT_RESERVE, cache: 0 });
    expect(estimateCall('', '', 1).input).toBe(IMAGE_INPUT_TOKENS);
  });
});

describe('splitUsage', () => {
  it('캐시 아닌 입력을 쓰고, 없으면 전체에서 캐시를 뺀다. 출력은 전체(추론 포함)', () => {
    expect(
      splitUsage({
        inputTokens: 1000,
        inputTokenDetails: { noCacheTokens: 700, cacheReadTokens: 250, cacheWriteTokens: 50 },
        outputTokens: 300,
      }),
    ).toEqual({ input: 700, output: 300, cacheRead: 250, cacheWrite: 50 });
    expect(splitUsage({ inputTokens: 1000, inputTokenDetails: { cacheReadTokens: 400 }, outputTokens: 5 })).toEqual({
      input: 600,
      output: 5,
      cacheRead: 400,
      cacheWrite: 0,
    });
  });

  it('입력·출력을 모두 모르면 null(어림을 남긴다). 이상한 값은 0', () => {
    expect(splitUsage(undefined)).toBeNull();
    expect(splitUsage({ inputTokenDetails: {} })).toBeNull();
    expect(splitUsage({ inputTokens: Number.NaN, outputTokens: -3 })).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });
});

describe('설정', () => {
  it('기본값은 검사를 통과한다', () => {
    expect(checkUsageSettings(DEFAULT_USAGE_SETTINGS)).toBeNull();
  });

  it('호출 수는 비울 수 없고, 출력은 호출당 상한보다 작을 수 없고, 기본값의 100배까지, 보관은 1~90일', () => {
    const withLimit = (metric: keyof UsageLimitValues, window: 'hour' | 'day', value: number | null) =>
      checkUsageSettings({
        ...DEFAULT_USAGE_SETTINGS,
        limits: {
          ...DEFAULT_USAGE_SETTINGS.limits,
          [metric]: { ...DEFAULT_USAGE_SETTINGS.limits[metric], [window]: value },
        },
      });
    expect(withLimit('calls', 'hour', null)).toEqual({ metric: 'calls', window: 'hour' });
    expect(withLimit('input', 'day', null)).toBeNull();
    expect(withLimit('output', 'hour', OUTPUT_RESERVE - 1)).toEqual({ metric: 'output', window: 'hour' });
    expect(withLimit('output', 'hour', OUTPUT_RESERVE)).toBeNull();
    expect(withLimit('calls', 'day', 30_000)).toBeNull();
    expect(withLimit('calls', 'day', 30_001)).toEqual({ metric: 'calls', window: 'day' });
    expect(withLimit('calls', 'hour', 0)).toEqual({ metric: 'calls', window: 'hour' });
    expect(withLimit('input', 'hour', 1.5)).toEqual({ metric: 'input', window: 'hour' });
    expect(checkUsageSettings({ ...DEFAULT_USAGE_SETTINGS, retentionDays: 0 })).toEqual({ retention: true });
    expect(checkUsageSettings({ ...DEFAULT_USAGE_SETTINGS, retentionDays: 91 })).toEqual({ retention: true });
    expect(checkUsageSettings({ ...DEFAULT_USAGE_SETTINGS, retentionDays: 90 })).toBeNull();
  });

  it('저장소 값을 읽을 때 틀린 칸은 기본값, null은 (호출 수 말고) 제한 없음', () => {
    expect(parseUsageSettings(undefined)).toEqual(DEFAULT_USAGE_SETTINGS);
    const parsed = parseUsageSettings({
      limits: { calls: { hour: null, day: 50 }, input: { hour: null, day: 'x' }, output: { hour: 10 } },
      retentionDays: 30,
    });
    expect(parsed.limits.calls).toEqual({ hour: 60, day: 50 });
    expect(parsed.limits.input).toEqual({ hour: null, day: 1_500_000 });
    expect(parsed.limits.output).toEqual({ hour: 60_000, day: 300_000 });
    expect(parsed.retentionDays).toBe(30);
  });

  it('화면이 보낸 값은 고치지 않고 읽는다: 모양이 틀리면 null, 범위는 따로 검사', () => {
    expect(toUsageSettings(DEFAULT_USAGE_SETTINGS)).toEqual(DEFAULT_USAGE_SETTINGS);
    const zero = { ...DEFAULT_USAGE_SETTINGS, retentionDays: 0 };
    expect(toUsageSettings(zero)).toEqual(zero);
    const cell = (value: unknown) => ({
      ...DEFAULT_USAGE_SETTINGS,
      limits: { ...DEFAULT_USAGE_SETTINGS.limits, cache: { hour: value, day: 1 } },
    });
    expect(toUsageSettings(cell(null))?.limits.cache).toEqual({ hour: null, day: 1 });
    expect(toUsageSettings(cell('5'))).toBeNull();
    expect(toUsageSettings(cell(undefined))).toBeNull();
    expect(
      toUsageSettings({ ...DEFAULT_USAGE_SETTINGS, limits: { ...DEFAULT_USAGE_SETTINGS.limits, input: 3 } }),
    ).toBeNull();
    expect(toUsageSettings({ limits: DEFAULT_USAGE_SETTINGS.limits })).toBeNull();
    expect(toUsageSettings({ retentionDays: 7 })).toBeNull();
    expect(toUsageSettings(null)).toBeNull();
    expect(toUsageSettings('x')).toBeNull();
  });
});

it('여러 칸의 한도를 영구 초과하면 첫 원인을 유지하고 일시 초과보다 우선한다', () => {
  const limits = only({ input: { hour: 10, day: 20 }, output: { hour: OUTPUT_RESERVE, day: null } });
  expect(checkQuota([entry(10, { output: 10 })], limits, call(100), NOW)).toMatchObject({
    retryAt: null,
    metric: 'input',
    window: 'hour',
  });
});
it('먼저 걸린 호출 한도가 더 늦게 해제되면 뒤의 한도가 덮지 않는다', () => {
  const limits = only({ calls: { hour: null, day: 1 }, input: { hour: 100, day: null } });
  expect(checkQuota([entry(1, { input: 2 })], limits, call(), NOW)).toMatchObject({ metric: 'calls', window: 'day' });
});
