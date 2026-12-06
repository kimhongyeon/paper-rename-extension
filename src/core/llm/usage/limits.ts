// 외부 LLM 사용 한도(PLAN.md 11.10, 6.6b). 순수 함수만 둔다(창 합산·막을지·다시 쓸 수 있는 시각·설정 검사·사용량 칸 나누기).
// - 외부 제공자 호출만 센다. 칸은 호출 수·입력(캐시 아닌)·출력(추론 포함)·캐시(읽기+쓰기), 창은 최근 1시간·최근 24시간(굴러가는 창).
// - 한도는 모든 외부 제공자 합계. 어느 칸이라도 넘으면 막는다. 출력은 호출당 상한(MAX_OUTPUT_TOKENS)을 미리 잡는다(넘지 않게).
// - 한도 칸이 null이면 그 칸은 제한 없음. 호출 수는 비울 수 없다(마지막 안전장치).

/** 한도 설정(local, sync하지 않는다). llmConfig와 따로 둔다(그 값을 고쳐 쓰는 곳이 이미 둘이다) */
export const LLM_USAGE_STORAGE_KEY = 'llmUsageLimits';

export const USAGE_METRICS = ['calls', 'input', 'output', 'cache'] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];
export const USAGE_WINDOWS = ['hour', 'day'] as const;
export type UsageWindow = (typeof USAGE_WINDOWS)[number];

export const WINDOW_MS: Readonly<Record<UsageWindow, number>> = { hour: 3_600_000, day: 86_400_000 };
export const DAY_MS = WINDOW_MS.day;

/** 외부 제공자의 호출당 출력 상한(providers/external/provider.ts와 같다). 한도 확인 때 이만큼 미리 잡는다 */
export const OUTPUT_RESERVE = 4096;
/** 이미지 한 장의 입력 어림(제공자마다 다르다: 대략 1천~3천 토큰). base64 글자 수로 세면 스캔본마다 한도를 넘는다 */
export const IMAGE_INPUT_TOKENS = 2000;

export type MetricLimits = Record<UsageWindow, number | null>;
export type UsageLimitValues = Record<UsageMetric, MetricLimits>;

export interface UsageSettings {
  limits: UsageLimitValues;
  /** 사용 기록 보관(일). 24시간 창을 계산해야 해서 1일 아래로는 못 내린다 */
  retentionDays: number;
}

export const DEFAULT_USAGE_SETTINGS: UsageSettings = {
  limits: {
    calls: { hour: 60, day: 300 },
    input: { hour: 300_000, day: 1_500_000 },
    output: { hour: 60_000, day: 300_000 },
    cache: { hour: 300_000, day: 1_500_000 },
  },
  retentionDays: 7,
};

export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 90;
/** 칸마다 기본값의 100배까지 */
export const LIMIT_MAX_FACTOR = 100;

/** 칸의 가장 작은 값: 출력은 호출당 미리 잡는 만큼(그보다 작으면 한 번도 부를 수 없다) */
export const limitFloor = (metric: UsageMetric): number => (metric === 'output' ? OUTPUT_RESERVE : 1);
export const limitCeiling = (metric: UsageMetric, window: UsageWindow): number =>
  (DEFAULT_USAGE_SETTINGS.limits[metric][window] as number) * LIMIT_MAX_FACTOR;

/** 칸 하나의 값이 맞는가(null은 제한 없음, 호출 수는 안 됨) */
export function validLimit(metric: UsageMetric, window: UsageWindow, value: number | null): boolean {
  if (value === null) return metric !== 'calls';
  return Number.isInteger(value) && value >= limitFloor(metric) && value <= limitCeiling(metric, window);
}

export type SettingsProblem = { metric: UsageMetric; window: UsageWindow } | { retention: true };

/** 저장할 값을 검사한다. 틀리면 그 칸 */
export function checkUsageSettings(settings: UsageSettings): SettingsProblem | null {
  for (const metric of USAGE_METRICS)
    for (const window of USAGE_WINDOWS)
      if (!validLimit(metric, window, settings.limits[metric][window])) return { metric, window };
  const days = settings.retentionDays;
  if (!Number.isInteger(days) || days < RETENTION_MIN_DAYS || days > RETENTION_MAX_DAYS) return { retention: true };
  return null;
}

/** 화면이 보낸 값을 그대로 읽는다(고치지 않는다: 모양이 틀리면 null, 범위는 checkUsageSettings가 본다) */
export function toUsageSettings(value: unknown): UsageSettings | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!raw.limits || typeof raw.limits !== 'object') return null;
  const limits = {} as UsageLimitValues;
  for (const metric of USAGE_METRICS) {
    const row = (raw.limits as Record<string, unknown>)[metric];
    if (!row || typeof row !== 'object') return null;
    limits[metric] = { hour: null, day: null };
    for (const window of USAGE_WINDOWS) {
      const cell = (row as Record<string, unknown>)[window];
      if (cell !== null && typeof cell !== 'number') return null;
      limits[metric][window] = cell;
    }
  }
  if (typeof raw.retentionDays !== 'number') return null;
  return { limits, retentionDays: raw.retentionDays };
}

/** 저장소 값을 읽는다. 틀린 칸은 기본값(호출 수를 비운 값도 기본값) */
export function parseUsageSettings(value: unknown): UsageSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const rawLimits = raw.limits && typeof raw.limits === 'object' ? (raw.limits as Record<string, unknown>) : {};
  const limits = {} as UsageLimitValues;
  for (const metric of USAGE_METRICS) {
    const row =
      rawLimits[metric] && typeof rawLimits[metric] === 'object' ? (rawLimits[metric] as Record<string, unknown>) : {};
    limits[metric] = { hour: null, day: null };
    for (const window of USAGE_WINDOWS) {
      const candidate = row[window] === null ? null : Number(row[window]);
      limits[metric][window] =
        row[window] !== undefined && validLimit(metric, window, candidate)
          ? candidate
          : DEFAULT_USAGE_SETTINGS.limits[metric][window];
    }
  }
  const days = Number(raw.retentionDays);
  return {
    limits,
    retentionDays:
      Number.isInteger(days) && days >= RETENTION_MIN_DAYS && days <= RETENTION_MAX_DAYS
        ? days
        : DEFAULT_USAGE_SETTINGS.retentionDays,
  };
}

/** 기록 한 줄(보낸 글·받은 글·키·주소는 남기지 않는다) */
export interface UsageEntry {
  /** 예약한 시각(정산해도 바꾸지 않는다: 창 계산이 흔들리지 않게) */
  at: number;
  provider: string;
  model: string;
  task: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** 사용량을 몰라 어림했다(사용량을 주지 않는 서버, 실패·시간 초과) */
  estimated: boolean;
  ok: boolean;
  /** reserved: 호출 전에 잡은 예상치(서비스 워커가 그 사이 꺼지면 이대로 센다), done: 정산함 */
  state: 'reserved' | 'done';
}

export type UsageAmount = Record<UsageMetric, number>;

const ZERO: UsageAmount = { calls: 0, input: 0, output: 0, cache: 0 };

export const amountOf = (entry: Pick<UsageEntry, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>): UsageAmount => ({
  calls: 1,
  input: entry.input,
  output: entry.output,
  cache: entry.cacheRead + entry.cacheWrite,
});

export type UsageTotals = Record<UsageWindow, UsageAmount>;

/** 창마다 합계(창 밖·앞날의 줄은 뺀다) */
export function usageTotals(entries: readonly UsageEntry[], now: number): UsageTotals {
  const totals: UsageTotals = { hour: { ...ZERO }, day: { ...ZERO } };
  for (const entry of entries)
    for (const window of USAGE_WINDOWS) {
      if (entry.at <= now - WINDOW_MS[window] || entry.at > now) continue;
      const amount = amountOf(entry);
      for (const metric of USAGE_METRICS) totals[window][metric] += amount[metric];
    }
  return totals;
}

/** 막힌 칸: 어느 칸·어느 창·한도, 그리고 다시 쓸 수 있는 시각(이번 호출이 혼자 한도보다 크면 null) */
export interface QuotaBlock {
  metric: UsageMetric;
  window: UsageWindow;
  limit: number;
  used: number;
  retryAt: number | null;
}

/** 이 칸·창에서 이번 호출(add)이 통과하는 가장 이른 시각. 지금 통과하면 now, 영영 못 하면 null */
function earliestPass(
  entries: readonly UsageEntry[],
  metric: UsageMetric,
  window: UsageWindow,
  limit: number,
  add: number,
  now: number,
): number | null {
  const inWindow = entries
    .filter((entry) => entry.at > now - WINDOW_MS[window] && entry.at <= now)
    .sort((a, b) => a.at - b.at);
  let used = inWindow.reduce((sum, entry) => sum + amountOf(entry)[metric], 0);
  const passes = (value: number) => value + add <= limit && (add > 0 || value < limit);
  if (passes(used)) return now;
  for (const entry of inWindow) {
    used -= amountOf(entry)[metric];
    // 이 줄이 창에서 빠지는 순간(at + 창 길이를 지나면 빠진다)
    if (passes(used)) return entry.at + WINDOW_MS[window];
  }
  // 창이 비어도 넘는다: 이번 호출 혼자 한도보다 크다(캐시는 더하는 것이 없어 여기 오지 않는다)
  return null;
}

/**
 * 이번 호출을 해도 되는가. 막히면 막힌 칸들 중 하나와, 모든 막힌 칸이 풀리는 가장 늦은 시각.
 * add: 호출 1, 입력 어림, 출력은 OUTPUT_RESERVE, 캐시 0.
 */
export function checkQuota(
  entries: readonly UsageEntry[],
  limits: UsageLimitValues,
  add: UsageAmount,
  now: number,
): QuotaBlock | null {
  const totals = usageTotals(entries, now);
  let block: QuotaBlock | null = null;
  let never = false;
  for (const metric of USAGE_METRICS)
    for (const window of USAGE_WINDOWS) {
      const limit = limits[metric][window];
      if (limit === null) continue;
      const at = earliestPass(entries, metric, window, limit, add[metric], now);
      if (at === now) continue;
      const candidate: QuotaBlock = { metric, window, limit, used: totals[window][metric], retryAt: at };
      if (at === null) {
        if (!never) block = candidate;
        never = true;
      } else if (!never && (!block || (block.retryAt ?? 0) < at)) block = candidate;
    }
  return block;
}

/** 이번 호출의 어림(호출 1, 입력: 글자 수/2 + 이미지 장수 × 고정값, 출력: 상한만큼, 캐시 0) */
export function estimateCall(system: string, prompt: string, images: number): UsageAmount {
  return {
    calls: 1,
    input: Math.ceil((system.length + prompt.length) / 2) + images * IMAGE_INPUT_TOKENS,
    output: OUTPUT_RESERVE,
    cache: 0,
  };
}

/** SDK 사용량(ai 7 LanguageModelUsage의 필요한 칸) */
export interface SdkUsage {
  inputTokens?: number | undefined;
  inputTokenDetails?: {
    noCacheTokens?: number | undefined;
    cacheReadTokens?: number | undefined;
    cacheWriteTokens?: number | undefined;
  };
  outputTokens?: number | undefined;
}

const count = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/**
 * SDK 사용량 → 기록 칸. 입력은 캐시 아닌 입력(noCacheTokens, 없으면 전체 − 캐시 읽기 − 캐시 쓰기). 출력은 추론 포함 전체.
 * 입력·출력을 모두 모르면 null(어림을 남긴다)
 */
export function splitUsage(
  usage: SdkUsage | undefined | null,
): Pick<UsageEntry, 'input' | 'output' | 'cacheRead' | 'cacheWrite'> | null {
  if (!usage || (usage.inputTokens === undefined && usage.outputTokens === undefined)) return null;
  const cacheRead = count(usage.inputTokenDetails?.cacheReadTokens);
  const cacheWrite = count(usage.inputTokenDetails?.cacheWriteTokens);
  const noCache = usage.inputTokenDetails?.noCacheTokens;
  const input =
    typeof noCache === 'number' ? count(noCache) : Math.max(0, count(usage.inputTokens) - cacheRead - cacheWrite);
  return { input, output: count(usage.outputTokens), cacheRead, cacheWrite };
}
