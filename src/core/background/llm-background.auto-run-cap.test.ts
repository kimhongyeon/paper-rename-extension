// 5.9(PLAN.md 11.8): 자동 실행 전역 상한. 시간당 내장 30회·외부 자동 보강 10회, 넘으면 모델을 부르지 않고, 정시가 지나면 다시 센다.
// 실패한 시도도 센다. 세는 값은 세션에 둔다(워커가 다시 떠도 남는다).
import { describe, expect, it, vi } from 'vitest';
import { AUTO_RUN_CAPS, AUTO_RUNS_SESSION_KEY, createLlmBackground } from './llm-background';
import { createLlmClient } from '../llm/client';
import { LLM_TASKS } from '../llm/tasks';
import type { Area } from '../vault/vault';
import { fakeProvider } from '../../../tests/helpers/fake-llm';

const PAGE = (n: number) =>
  `https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART${n}`;
const REPLY = '{"title":"백제 한성기 몽촌토성의 축조 목적과 기능","authors":["김영희"]}';

function memoryArea(): Area & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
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

function setup(options: { autoExternal?: boolean; session?: ReturnType<typeof memoryArea> } = {}) {
  const builtin = fakeProvider({ replies: [REPLY] });
  const external = fakeProvider({ kind: 'external', replies: [REPLY] });
  const session = options.session ?? memoryArea();
  let clock = Date.UTC(2026, 11, 4, 10, 5);
  const finished: boolean[] = [];
  let resolveNext: (() => void) | undefined;
  const llm = createLlmBackground({
    client: createLlmClient({ providers: { builtin, external }, autoExternal: () => options.autoExternal ?? false }),
    tasks: LLM_TASKS,
    estimates: { keyFor: (url) => url, has: (_key, cb) => cb(false), save: (_key, _fields, cb) => cb?.(true) },
    autoRuns: { session, autoExternal: async () => options.autoExternal ?? false, now: () => clock },
    onAutoExtractDone: (_key, saved) => {
      finished.push(saved);
      resolveNext?.();
    },
  });
  let n = 0;
  async function autoRun(text = '백제 한성기 몽촌토성의 축조 목적과 기능 김영희') {
    n += 1;
    const next = new Promise<void>((resolve) => (resolveNext = resolve));
    llm.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(n), text, doi: '', title: '' }, {}, () => {});
    await next;
  }
  return { builtin, external, session, finished, autoRun, setClock: (ms: number) => (clock = ms), clock: () => clock };
}

describe('자동 실행 전역 상한(5.9)', () => {
  it('현재 시간의 손상된 실행 횟수는 0부터 다시 세고 정상 횟수를 저장한다', async () => {
    const session = memoryArea();
    const now = Date.UTC(2026, 11, 4, 10, 5);
    session.data[AUTO_RUNS_SESSION_KEY] = { hour: Math.floor(now / 3_600_000), count: '손상된 값' };
    const t = setup({ session });
    await t.autoRun();
    expect(t.builtin.calls).toHaveLength(1);
    expect(session.data[AUTO_RUNS_SESSION_KEY]).toEqual({ hour: Math.floor(now / 3_600_000), count: 1 });
  });

  it(`내장: 시간당 ${AUTO_RUN_CAPS.builtin}회까지, 넘으면 모델을 부르지 않는다, 정시가 지나면 다시 센다`, async () => {
    const t = setup();
    for (let i = 0; i < AUTO_RUN_CAPS.builtin; i++) await t.autoRun();
    expect(t.builtin.calls).toHaveLength(AUTO_RUN_CAPS.builtin);
    await t.autoRun();
    expect(t.builtin.calls).toHaveLength(AUTO_RUN_CAPS.builtin);
    expect(t.finished.at(-1)).toBe(false);
    t.setClock(Date.UTC(2026, 11, 4, 11, 0));
    await t.autoRun();
    expect(t.builtin.calls).toHaveLength(AUTO_RUN_CAPS.builtin + 1);
  });

  it(`외부 자동 보강을 켜면 더 낮게(${AUTO_RUN_CAPS.external}회)`, async () => {
    const t = setup({ autoExternal: true });
    for (let i = 0; i < AUTO_RUN_CAPS.external + 2; i++) await t.autoRun();
    expect(t.external.calls.length + t.builtin.calls.length).toBe(AUTO_RUN_CAPS.external);
  });

  it('원문 대조 실패로 다시 부를 때도 남은 한도를 지킨다', async () => {
    const t = setup();
    await t.autoRun('원문에 제목 없음');
    expect(t.builtin.calls).toHaveLength(2);
    expect(t.finished).toEqual([false]);
    for (let i = 2; i < AUTO_RUN_CAPS.builtin - 1; i++) await t.autoRun();
    expect(t.finished.at(-1)).toBe(true);
    await t.autoRun('원문에 제목 없음');
    expect(t.builtin.calls).toHaveLength(AUTO_RUN_CAPS.builtin);
    expect(t.finished.at(-1)).toBe(false);
    await t.autoRun();
    expect(t.builtin.calls).toHaveLength(AUTO_RUN_CAPS.builtin);
  });

  it('세는 값은 세션에 있어 워커가 다시 떠도 이어 센다', async () => {
    const first = setup();
    for (let i = 0; i < AUTO_RUN_CAPS.builtin; i++) await first.autoRun();
    expect(first.session.data[AUTO_RUNS_SESSION_KEY]).toMatchObject({ count: AUTO_RUN_CAPS.builtin });
    const restarted = setup({ session: first.session });
    await restarted.autoRun();
    expect(restarted.builtin.calls).toHaveLength(0);
  });
});

it('주소가 없는 자동 추출 요청은 모델이나 저장소를 사용하지 않는다', () => {
  const builtin = fakeProvider({ replies: [REPLY] });
  const keyFor = vi.fn();
  const background = createLlmBackground({
    client: createLlmClient({ providers: { builtin } }),
    tasks: LLM_TASKS,
    estimates: { keyFor, has: vi.fn(), save: vi.fn() },
  });
  expect(background.onMessage({ type: 'llm-auto-extract', text: '본문' }, {}, vi.fn())).toBe(false);
  expect(keyFor).not.toHaveBeenCalled();
  expect(builtin.calls).toHaveLength(0);
});

it('자동 분석에서 모델을 받을 수 있을 때만 해당 탭의 안내를 요청한다', async () => {
  const offerDownload = vi.fn();
  for (const reason of ['unsupported', 'downloading', 'needs-download'] as const) {
    const builtin = fakeProvider({ available: false, reason });
    await new Promise<void>((resolve) => {
      const background = createLlmBackground({
        client: createLlmClient({ providers: { builtin } }),
        tasks: LLM_TASKS,
        offerDownload,
        estimates: { keyFor: (url) => url, has: (_key, cb) => cb(false), save: vi.fn() },
        onAutoExtractDone: () => resolve(),
      });
      background.onMessage(
        { type: 'llm-auto-extract', pageUrl: PAGE(1), text: '논문 정보', doi: '', title: '' },
        { tab: { id: 13 } },
        () => {},
      );
    });
    expect(builtin.calls).toHaveLength(0);
  }
  expect(offerDownload).toHaveBeenCalledTimes(2);
  expect(offerDownload).toHaveBeenCalledWith(PAGE(1), 13, PAGE(1));
});

it('이미 저장된 논문은 자동 분석하지 않고 완료를 알린다', async () => {
  const builtin = fakeProvider({ replies: [REPLY] });
  const save = vi.fn();
  const done = vi.fn();
  const background = createLlmBackground({
    client: createLlmClient({ providers: { builtin } }),
    tasks: LLM_TASKS,
    estimates: { keyFor: (url) => url, has: (_key, callback) => callback(true), save },
    onAutoExtractDone: done,
  });
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(1), text: '논문 정보' }, {}, vi.fn());
  expect(done).toHaveBeenCalledExactlyOnceWith(PAGE(1), false);
  expect(builtin.calls).toHaveLength(0);
  expect(save).not.toHaveBeenCalled();
});

it('자동 분석이 빈 서지만 반환하면 저장하지 않고 다음 논문을 계속 분석할 수 있다', async () => {
  const builtin = fakeProvider({ replies: ['{"title":"","authors":[]}'] });
  const save = vi.fn();
  const done = vi.fn();
  const task = LLM_TASKS.find((item) => item.name === 'extract-bib')!;
  const background = createLlmBackground({
    client: createLlmClient({ providers: { builtin } }),
    tasks: [{ ...task, postProcess: undefined }],
    estimates: { keyFor: (url) => url, has: (_key, callback) => callback(false), save },
    onAutoExtractDone: done,
  });
  for (const page of [PAGE(1), PAGE(2)]) {
    background.onMessage({ type: 'llm-auto-extract', pageUrl: page, text: '논문 정보' }, {}, vi.fn());
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(page, false));
  }
  expect(builtin.calls).toHaveLength(2);
  expect(save).not.toHaveBeenCalled();
});

it('자동 실행 횟수 저장소를 읽지 못하면 모델을 호출하지 않는다', async () => {
  const builtin = fakeProvider({ replies: [REPLY] });
  const session = memoryArea();
  session.get = async () => {
    throw new Error('storage unavailable');
  };
  const done = vi.fn();
  const background = createLlmBackground({
    client: createLlmClient({ providers: { builtin } }),
    tasks: LLM_TASKS,
    estimates: { keyFor: (url) => url, has: (_key, callback) => callback(false), save: vi.fn() },
    autoRuns: { session, autoExternal: async () => false },
    onAutoExtractDone: done,
  });
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(2), text: '논문 정보' }, {}, vi.fn());
  await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith(PAGE(2), false));
  expect(builtin.calls).toHaveLength(0);
});

it('하나의 자동 분석이 진행 중이면 다른 요청은 동시에 시작하지 않는다', () => {
  const builtin = fakeProvider({ replies: [REPLY] });
  let finishLookup: ((has: boolean) => void) | undefined;
  const has = vi.fn((_key: string, callback: (has: boolean) => void) => {
    finishLookup = callback;
  });
  const done = vi.fn();
  const background = createLlmBackground({
    client: createLlmClient({ providers: { builtin } }),
    tasks: LLM_TASKS,
    estimates: { keyFor: (url) => url, has, save: vi.fn() },
    onAutoExtractDone: done,
  });
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(1), text: '본문' }, {}, vi.fn());
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(2), text: '본문' }, {}, vi.fn());
  expect(has).toHaveBeenCalledOnce();
  finishLookup?.(true);
  expect(done).toHaveBeenCalledExactlyOnceWith(PAGE(1), false);
  expect(builtin.calls).toHaveLength(0);
});

it('추정 저장에 실패하면 실패로 알리고 다음 논문은 분석할 수 있다', async () => {
  const builtin = fakeProvider({ replies: [REPLY] });
  const save = vi.fn((_key, _fields, callback?: (ok: boolean) => void) => callback?.(false));
  const done = vi.fn();
  const background = createLlmBackground({
    client: createLlmClient({ providers: { builtin } }),
    tasks: LLM_TASKS,
    estimates: { keyFor: (url) => url, has: (_key, callback) => callback(false), save },
    onAutoExtractDone: done,
  });
  const text = '백제 한성기 몽촌토성의 축조 목적과 기능 김영희';
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(1), text }, {}, vi.fn());
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(PAGE(1), false));
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(2), text }, {}, vi.fn());
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(PAGE(2), false));
  expect(save).toHaveBeenCalledTimes(2);
  expect(builtin.calls).toHaveLength(2);
});

it('자동 분석 중 예외가 나면 저장하지 않고 다음 요청을 받을 수 있다', async () => {
  const builtin = fakeProvider({ replies: [REPLY] });
  const client = createLlmClient({ providers: { builtin } });
  const generate = vi.spyOn(client, 'generateObject').mockRejectedValueOnce(new Error('unexpected error'));
  const save = vi.fn((_key, _fields, callback?: (ok: boolean) => void) => callback?.(true));
  const done = vi.fn();
  const background = createLlmBackground({
    client,
    tasks: LLM_TASKS,
    estimates: { keyFor: (url) => url, has: (_key, callback) => callback(false), save },
    onAutoExtractDone: done,
  });
  const text = '백제 한성기 몽촌토성의 축조 목적과 기능 김영희';
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(1), text }, {}, vi.fn());
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(PAGE(1), false));
  expect(save).not.toHaveBeenCalled();
  background.onMessage({ type: 'llm-auto-extract', pageUrl: PAGE(2), text }, {}, vi.fn());
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith(PAGE(2), true));
  expect(generate).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledOnce();
});
