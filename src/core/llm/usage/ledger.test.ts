// @vitest-environment node
// 6.6b(PLAN.md 11.10): 사용 기록(IndexedDB)과 한도 관문. 확인·예약은 한 줄로, 예약을 못 적으면 부르지 않음, 정산, 보관 기간.
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createUsageGate, createUsageLedger } from './ledger';
import { DEFAULT_USAGE_SETTINGS, OUTPUT_RESERVE, type UsageSettings } from './limits';

const DAY = 86_400_000;
const amount = (input = 100) => ({ calls: 1, input, output: OUTPUT_RESERVE, cache: 0 });
const call = (task = 'pdf-bib', input = 100) => ({ provider: 'openai', model: 'gpt-x', task, amount: amount(input) });

function setup(settings: UsageSettings = DEFAULT_USAGE_SETTINGS, start = 1_800_000_000_000) {
  const ledger = createUsageLedger(new IDBFactory(), IDBKeyRange);
  let clock = start;
  const gate = createUsageGate({ ledger, settings: async () => settings, now: () => clock });
  return { ledger, gate, advance: (ms: number) => (clock += ms), now: () => clock };
}

const tight = (calls: number): UsageSettings => ({
  ...DEFAULT_USAGE_SETTINGS,
  limits: { ...DEFAULT_USAGE_SETTINGS.limits, calls: { hour: calls, day: 300 } },
});

describe('사용 한도 관문', () => {
  it('DB 업그레이드 중 사용 기록 저장소가 이미 있으면 다시 만들지 않고 기록을 보존한다', async () => {
    const factory = new IDBFactory();
    const open = factory.open.bind(factory);
    vi.spyOn(factory, 'open').mockImplementation((name, version) => {
      const request = open(name, version);
      request.addEventListener('upgradeneeded', () => {
        const store = request.result.createObjectStore('calls', { autoIncrement: true });
        store.createIndex('at', 'at');
        store.add({ at: 100, provider: 'openai', task: 'existing' });
      });
      return request;
    });
    const ledger = createUsageLedger(factory, IDBKeyRange);
    await expect(ledger.since(0)).resolves.toEqual([expect.objectContaining({ at: 100, task: 'existing' })]);
  });
  it('사용량 DB 열기에 실패하면 오류를 알리고 다음 시도에 다시 연다', async () => {
    const factory = new IDBFactory();
    const open = factory.open.bind(factory);
    vi.spyOn(factory, 'open')
      .mockImplementationOnce(() => {
        const request = { error: new Error('database unavailable'), onerror: null } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request;
      })
      .mockImplementation(open);
    const ledger = createUsageLedger(factory, IDBKeyRange);
    await expect(ledger.since(0)).rejects.toThrow('database unavailable');
    await expect(ledger.since(0)).resolves.toEqual([]);
  });

  it('한 번 설정 읽기에 실패해도 다음 예약은 진행한다', async () => {
    const ledger = createUsageLedger(new IDBFactory(), IDBKeyRange);
    const settings = vi.fn().mockRejectedValueOnce(new Error('read')).mockResolvedValue(DEFAULT_USAGE_SETTINGS);
    const gate = createUsageGate({ ledger, settings, now: () => 1_800_000_000_000 });
    await expect(gate.reserve(call())).rejects.toThrow('read');
    expect((await gate.reserve(call())).ok).toBe(true);
    expect(await ledger.since(0)).toHaveLength(1);
  });

  it('만료 기록 정리나 호출 결과 기록이 실패해도 예약과 정산을 계속한다', async () => {
    const ledger = createUsageLedger(new IDBFactory(), IDBKeyRange);
    vi.spyOn(ledger, 'prune').mockRejectedValue(new Error('prune'));
    const gate = createUsageGate({
      ledger,
      settings: async () => DEFAULT_USAGE_SETTINGS,
      now: () => 1_800_000_000_000,
    });
    const result = await gate.reserve(call());
    if (!result.ok) throw new Error('not reserved');
    vi.spyOn(ledger, 'put').mockRejectedValue(new Error('write'));
    await expect(gate.settle(result.reservation, null, false)).resolves.toBeUndefined();
    expect(await ledger.since(0)).toMatchObject([{ state: 'reserved', estimated: true }]);
  });
  it('예약 줄(예상치)을 먼저 적고, 정산하면 실제 사용량으로 고친다(시각은 예약 시각 그대로)', async () => {
    const { ledger, gate, advance, now } = setup();
    const reserved = await gate.reserve(call());
    if (!reserved.ok || !('reservation' in reserved)) throw new Error('not reserved');
    const at = now();
    expect(await ledger.since(0)).toEqual([
      expect.objectContaining({
        at,
        task: 'pdf-bib',
        input: 100,
        output: OUTPUT_RESERVE,
        state: 'reserved',
        estimated: true,
      }),
    ]);
    advance(5000);
    await gate.settle(reserved.reservation, { input: 80, output: 20, cacheRead: 5, cacheWrite: 0 }, true);
    expect(await ledger.since(0)).toEqual([
      expect.objectContaining({ at, input: 80, output: 20, cacheRead: 5, state: 'done', estimated: false, ok: true }),
    ]);
  });

  it('사용량을 모르면 예상 입력을 남기고 출력은 0(estimated). 실패한 호출도 호출 수에 센다', async () => {
    const { ledger, gate } = setup(tight(1));
    const reserved = await gate.reserve(call());
    if (!reserved.ok || !('reservation' in reserved)) throw new Error('not reserved');
    await gate.settle(reserved.reservation, null, false);
    expect(await ledger.since(0)).toEqual([
      expect.objectContaining({ input: 100, output: 0, estimated: true, ok: false, state: 'done' }),
    ]);
    expect(await gate.reserve(call())).toMatchObject({ ok: false, block: { metric: 'calls', window: 'hour' } });
  });

  it('동시에 들어온 호출은 한 줄로 확인해 한도만큼만 통과한다', async () => {
    const { gate } = setup(tight(2));
    const results = await Promise.all([gate.reserve(call()), gate.reserve(call()), gate.reserve(call())]);
    expect(results.map((r) => r.ok)).toEqual([true, true, false]);
  });

  it('창이 지나면 다시 통과한다', async () => {
    const { gate, advance } = setup(tight(1));
    expect((await gate.reserve(call())).ok).toBe(true);
    const blocked = await gate.reserve(call());
    expect(blocked).toMatchObject({ ok: false });
    advance(3_600_000);
    expect((await gate.reserve(call())).ok).toBe(true);
  });

  it('기록을 못 읽거나 못 적으면 통과시키지 않는다(ledger)', async () => {
    const { ledger, gate } = setup();
    ledger.add = async () => Promise.reject(new Error('quota'));
    expect(await gate.reserve(call())).toEqual({ ok: false, reason: 'ledger' });
    ledger.since = async () => Promise.reject(new Error('gone'));
    expect(await gate.reserve(call())).toEqual({ ok: false, reason: 'ledger' });
  });

  it('앞의 예약이 실패해도 줄이 멈추지 않는다', async () => {
    const { ledger, gate } = setup();
    const add = ledger.add;
    let first = true;
    ledger.add = async (entry) => {
      if (first) {
        first = false;
        throw new Error('once');
      }
      return add(entry);
    };
    const [a, b] = await Promise.all([gate.reserve(call()), gate.reserve(call())]);
    expect([a.ok, b.ok]).toEqual([false, true]);
  });

  it('보관 기간이 1일이면 정확히 24시간이 지난 예약만 지우고 뒤늦은 정산으로 되살리지 않는다', async () => {
    const { ledger, gate, advance } = setup({ ...DEFAULT_USAGE_SETTINGS, retentionDays: 1 });
    const old = await gate.reserve(call('old'));
    if (!old.ok) throw new Error('not reserved');
    advance(DAY - 1);
    await gate.reserve(call('recent'));
    expect((await gate.status()).totals.day.calls).toBe(2);
    advance(1);
    expect((await gate.status()).totals.day.calls).toBe(1);
    await gate.settle(old.reservation, null, false);
    expect((await ledger.since(0)).map((e) => e.task)).toEqual(['recent']);
  });

  it('호출 도중 기록을 지운 뒤 응답이 와도 새 호출의 한도와 기록은 그대로다', async () => {
    const { ledger, gate } = setup(tight(2));
    const first = await gate.reserve(call('before'));
    if (!first.ok) throw new Error('not reserved');
    await gate.clear();
    await gate.reserve(call('after'));
    await gate.settle(first.reservation, { input: 90, output: 5, cacheRead: 0, cacheWrite: 0 }, true);
    expect((await ledger.since(0)).map((e) => e.task)).toEqual(['after']);
    expect((await gate.reserve(call('another'))).ok).toBe(true);
  });

  it('보관 기간이 지난 줄은 지운다(기본 7일)', async () => {
    const { ledger, gate, advance } = setup();
    await gate.reserve(call('old'));
    advance(7 * DAY - 1);
    await gate.reserve(call('kept'));
    expect((await ledger.since(0)).map((e) => e.task)).toEqual(['old', 'kept']);
    advance(2);
    await gate.status();
    expect((await ledger.since(0)).map((e) => e.task)).toEqual(['kept']);
  });

  it('상태: 창마다·제공자마다 합계와 지금 막혔는지, 지우기', async () => {
    const { gate, ledger } = setup(tight(2));
    await gate.reserve(call());
    await gate.reserve({ ...call(), provider: 'anthropic' });
    const status = await gate.status();
    expect(status.totals.hour).toMatchObject({ calls: 2, input: 200 });
    expect(status.byProvider.anthropic?.hour.calls).toBe(1);
    expect(status.block).toMatchObject({ metric: 'calls', window: 'hour', limit: 2 });
    await gate.clear();
    expect(await ledger.since(0)).toEqual([]);
    expect((await gate.status()).block).toBeNull();
  });

  describe('상태의 막힘은 실제로 막힌 호출을 따른다(보통 크기 확인은 큰 호출을 놓친다)', () => {
    const inputLimit = (hour: number): UsageSettings => ({
      ...DEFAULT_USAGE_SETTINGS,
      limits: { ...DEFAULT_USAGE_SETTINGS.limits, input: { hour, day: null } },
    });

    it('혼자 한도보다 큰 호출이 막히면 상태도 막힘(다시 쓸 시각 없음). 작은 호출이 지나가도, 한도를 바꾸면 풀림', async () => {
      let settings = inputLimit(1000);
      const ledger = createUsageLedger(new IDBFactory(), IDBKeyRange);
      const gate = createUsageGate({ ledger, settings: async () => settings, now: () => 1_800_000_000_000 });
      expect(await gate.reserve(call('pdf-bib', 5000))).toMatchObject({ ok: false, block: { retryAt: null } });
      expect((await gate.status()).block).toMatchObject({ metric: 'input', window: 'hour', retryAt: null });
      expect((await gate.reserve(call('ping', 100))).ok).toBe(true);
      expect((await gate.status()).block).toMatchObject({ metric: 'input', retryAt: null });
      settings = inputLimit(10_000);
      expect((await gate.status()).block).toBeNull();
    });

    it('다시 쓸 시각이 지나면 보통 크기 확인으로 돌아간다. 지우면 잊는다', async () => {
      const { gate, advance } = setup(inputLimit(1000));
      expect((await gate.reserve(call('a', 800))).ok).toBe(true);
      const blocked = await gate.reserve(call('b', 600));
      expect(blocked).toMatchObject({ ok: false, block: { metric: 'input', retryAt: expect.any(Number) } });
      expect((await gate.status()).block).toMatchObject({ metric: 'input' });
      advance(3_600_000);
      expect((await gate.status()).block).toBeNull();
      await gate.reserve(call('c', 800));
      await gate.reserve(call('d', 600));
      await gate.clear();
      expect((await gate.status()).block).toBeNull();
    });

    it('막혔던 만큼 큰 호출이 지나가면 막힘이 끝난다(정산으로 실제 사용량이 줄어든 경우)', async () => {
      const { gate } = setup(inputLimit(1000));
      const first = await gate.reserve(call('a', 600));
      expect((await gate.reserve(call('b', 600))).ok).toBe(false);
      if (!first.ok) throw new Error('first');
      await gate.settle(first.reservation, { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 }, true);
      expect((await gate.reserve(call('c', 100))).ok).toBe(true);
      expect((await gate.status()).block).toMatchObject({ metric: 'input' });
      expect((await gate.reserve(call('d', 600))).ok).toBe(true);
      expect((await gate.status()).block).toBeNull();
    });
  });
});

it('사용 기록 추가가 IndexedDB 요청 단계에서 실패하면 오류를 전달한다', async () => {
  const error = new Error('write failed');
  const factory = new IDBFactory();
  const originalOpen = factory.open.bind(factory);
  vi.spyOn(factory, 'open').mockImplementation((name, version) => {
    const request = originalOpen(name, version);
    request.addEventListener('success', () => {
      const originalTransaction = request.result.transaction.bind(request.result);
      vi.spyOn(request.result, 'transaction').mockImplementation((storeNames, mode) => {
        const tx = originalTransaction(storeNames, mode);
        const originalStore = tx.objectStore.bind(tx);
        vi.spyOn(tx, 'objectStore').mockImplementation((storeName) => {
          const store = originalStore(storeName);
          vi.spyOn(store, 'add').mockImplementation(() => {
            const failed = { error, onerror: null } as unknown as IDBRequest<IDBValidKey>;
            queueMicrotask(() => failed.onerror?.(new Event('error')));
            return failed;
          });
          return store;
        });
        return tx;
      });
    });
    return request;
  });
  const ledger = createUsageLedger(factory, IDBKeyRange);
  const gate = createUsageGate({ ledger, settings: async () => DEFAULT_USAGE_SETTINGS, now: () => 1_800_000_000_000 });
  expect(await gate.reserve(call())).toEqual({ ok: false, reason: 'ledger' });
});

it('오래된 사용 기록을 순회하다 실패하면 오류를 전달하고 다음 조회를 허용한다', async () => {
  const error = new Error('cursor failed');
  const factory = new IDBFactory();
  const originalOpen = factory.open.bind(factory);
  vi.spyOn(factory, 'open').mockImplementation((name, version) => {
    const request = originalOpen(name, version);
    request.addEventListener('success', () => {
      const originalTransaction = request.result.transaction.bind(request.result);
      vi.spyOn(request.result, 'transaction').mockImplementation((storeNames, mode) => {
        const tx = originalTransaction(storeNames, mode);
        const originalStore = tx.objectStore.bind(tx);
        vi.spyOn(tx, 'objectStore').mockImplementation((storeName) => {
          const store = originalStore(storeName);
          const originalIndex = store.index.bind(store);
          vi.spyOn(store, 'index').mockImplementation((name) => {
            const index = originalIndex(name);
            vi.spyOn(index, 'openCursor').mockImplementation(() => {
              const failed = { error, onerror: null } as unknown as IDBRequest<IDBCursorWithValue | null>;
              queueMicrotask(() => failed.onerror?.(new Event('error')));
              return failed;
            });
            return index;
          });
          return store;
        });
        return tx;
      });
    });
    return request;
  });
  const broken = createUsageLedger(factory, IDBKeyRange);
  await expect(broken.prune(Date.now())).rejects.toBe(error);
  await expect(broken.since(0)).resolves.toEqual([]);
});
