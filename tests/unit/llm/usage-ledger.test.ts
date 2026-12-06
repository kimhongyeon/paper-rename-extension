// @vitest-environment node
// 6.6b(PLAN.md 11.10): 사용 기록(IndexedDB)과 한도 관문. 확인·예약은 한 줄로, 예약을 못 적으면 부르지 않음, 정산, 보관 기간.
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createUsageGate, createUsageLedger } from '../../../src/core/llm/usage/ledger';
import { DEFAULT_USAGE_SETTINGS, OUTPUT_RESERVE, type UsageSettings } from '../../../src/core/llm/usage/limits';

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
});
