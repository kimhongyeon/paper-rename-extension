// 외부 LLM 사용 기록과 한도 관문(PLAN.md 11.10, 6.6b). 백그라운드(서비스 워커)에서만 쓴다.
// - 기록: IndexedDB `paper-rename-llm-usage`, 저장소 `calls`(`at` 색인). 작업 이름·제공자·모델·토큰 수만 남긴다.
// - 관문: 확인 → 예약을 한 줄로 세운다(동시에 들어온 호출이 함께 통과하지 않게). 호출 자체(네트워크)는 줄 밖에서 한다.
//   예약 줄을 못 적으면 부르지 않는다. 정산을 못 하면 예약 줄(예상치)이 남아 그대로 센다(보수적으로).
// - 보관 기간이 지난 줄은 예약할 때와 상태를 볼 때 지운다.
import {
  checkQuota,
  DAY_MS,
  OUTPUT_RESERVE,
  usageTotals,
  type QuotaBlock,
  type UsageAmount,
  type UsageEntry,
  type UsageSettings,
  type UsageTotals,
} from './limits';

export const USAGE_DB_NAME = 'paper-rename-llm-usage';
const USAGE_DB_VERSION = 1;
const CALLS_STORE = 'calls';
const AT_INDEX = 'at';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** keyRange: 시험(node)에는 전역 IDBKeyRange가 없어 fake-indexeddb의 것을 넘긴다 */
export function createUsageLedger(
  factory: IDBFactory = globalThis.indexedDB,
  keyRange: typeof IDBKeyRange = globalThis.IDBKeyRange,
) {
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(USAGE_DB_NAME, USAGE_DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(CALLS_STORE))
          req.result.createObjectStore(CALLS_STORE, { autoIncrement: true }).createIndex(AT_INDEX, AT_INDEX);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        db = null;
        reject(req.error);
      };
    }));
  const store = async (mode: IDBTransactionMode) =>
    (await open()).transaction(CALLS_STORE, mode).objectStore(CALLS_STORE);
  return {
    async add(entry: UsageEntry): Promise<number> {
      return Number(await request((await store('readwrite')).add(entry)));
    },
    async put(id: number, entry: UsageEntry): Promise<void> {
      // 응답을 기다리는 동안 사용자가 지웠거나 보관 기간이 지난 기록은 다시 만들지 않는다.
      const cursor = await request((await store('readwrite')).openCursor(id));
      if (cursor) await request(cursor.update(entry));
    },
    /** at > after 인 줄 */
    async since(after: number): Promise<UsageEntry[]> {
      return (await request(
        (await store('readonly')).index(AT_INDEX).getAll(keyRange.lowerBound(after, true)),
      )) as UsageEntry[];
    },
    /** at <= before 인 줄을 지운다 */
    async prune(before: number): Promise<void> {
      const index = (await store('readwrite')).index(AT_INDEX);
      await new Promise<void>((resolve, reject) => {
        const cursor = index.openCursor(keyRange.upperBound(before));
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) return resolve();
          current.delete();
          current.continue();
        };
        cursor.onerror = () => reject(cursor.error);
      });
    },
    async clear(): Promise<void> {
      await request((await store('readwrite')).clear());
    },
  };
}

export type UsageLedger = ReturnType<typeof createUsageLedger>;

export interface Reservation {
  id: number;
  entry: UsageEntry;
}

export type ReserveResult =
  { ok: true; reservation: Reservation } | { ok: false; block: QuotaBlock } | { ok: false; reason: 'ledger' };

export interface UsageStatus {
  settings: UsageSettings;
  totals: UsageTotals;
  /** 제공자마다 나눈 합계 */
  byProvider: Record<string, UsageTotals>;
  /**
   * 막혀 있는지: 최근에 실제로 막힌 호출이 아직 막혀 있으면 그것(큰 호출은 다시 쓸 시각이 더 늦거나 없다),
   * 아니면 보통 크기의 호출(입력 0, 출력 예약)을 해 보면 막히는지
   */
  block: QuotaBlock | null;
}

export interface UsageGate {
  reserve(call: { provider: string; model: string; task: string; amount: UsageAmount }): Promise<ReserveResult>;
  /** 실제 사용량으로 고친다(사용량을 모르면 예상 입력을 남기고 출력 0, estimated). 실패해도 던지지 않는다 */
  settle(
    reservation: Reservation,
    usage: Pick<UsageEntry, 'input' | 'output' | 'cacheRead' | 'cacheWrite'> | null,
    ok: boolean,
  ): Promise<void>;
  status(): Promise<UsageStatus>;
  clear(): Promise<void>;
}

export function createUsageGate(deps: {
  ledger: UsageLedger;
  settings: () => Promise<UsageSettings>;
  now?: () => number;
}): UsageGate {
  const now = deps.now ?? Date.now;
  let line: Promise<unknown> = Promise.resolve();
  /** 마지막으로 막힌 호출과 그 칸에 필요했던 양(메모리에만. 서비스 워커가 다시 뜨면 보통 크기 확인으로 돌아간다) */
  let last: { block: QuotaBlock; need: number } | null = null;
  /** 한도를 바꾸지 않았고 다시 쓸 시각이 아직 오지 않았으면 그대로 막혀 있다 */
  const stillBlocked = (block: QuotaBlock, settings: UsageSettings, at: number) =>
    settings.limits[block.metric][block.window] === block.limit && (block.retryAt === null || block.retryAt > at);
  /** 확인과 예약을 한 줄로(line은 늘 성공으로 끝나므로 앞의 것이 실패해도 다음은 돈다) */
  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const next = line.then(work);
    line = next.catch(() => undefined);
    return next;
  };

  async function recent(settings: UsageSettings, at: number): Promise<UsageEntry[]> {
    await deps.ledger.prune(at - settings.retentionDays * DAY_MS).catch(() => undefined);
    return deps.ledger.since(at - DAY_MS);
  }

  return {
    reserve(call) {
      return queued(async (): Promise<ReserveResult> => {
        // 설정은 IndexedDB 거래 밖에서 먼저 읽는다
        const settings = await deps.settings();
        const at = now();
        let entries: UsageEntry[];
        try {
          entries = await recent(settings, at);
        } catch {
          return { ok: false, reason: 'ledger' };
        }
        const block = checkQuota(entries, settings.limits, call.amount, at);
        if (block) {
          last = { block, need: call.amount[block.metric] };
          return { ok: false, block };
        }
        // 막혔던 것만큼 큰 호출이 지나가면 그 막힘은 끝났다
        if (last && call.amount[last.block.metric] >= last.need) last = null;
        const entry: UsageEntry = {
          at,
          provider: call.provider,
          model: call.model,
          task: call.task,
          input: call.amount.input,
          output: call.amount.output,
          cacheRead: call.amount.cache,
          cacheWrite: 0,
          estimated: true,
          ok: false,
          state: 'reserved',
        };
        try {
          return { ok: true, reservation: { id: await deps.ledger.add(entry), entry } };
        } catch {
          return { ok: false, reason: 'ledger' };
        }
      });
    },

    async settle(reservation, usage, ok) {
      const { id, entry } = reservation;
      const settled: UsageEntry = usage
        ? { ...entry, ...usage, estimated: false, ok, state: 'done' }
        : { ...entry, output: 0, estimated: true, ok, state: 'done' };
      await deps.ledger.put(id, settled).catch(() => undefined);
    },

    async status() {
      const settings = await deps.settings();
      const at = now();
      const entries = await recent(settings, at);
      const byProvider: Record<string, UsageTotals> = {};
      for (const provider of new Set(entries.map((entry) => entry.provider)))
        byProvider[provider] = usageTotals(
          entries.filter((entry) => entry.provider === provider),
          at,
        );
      return {
        settings,
        totals: usageTotals(entries, at),
        byProvider,
        block:
          (last && stillBlocked(last.block, settings, at) ? last.block : null) ??
          checkQuota(entries, settings.limits, { calls: 1, input: 0, output: OUTPUT_RESERVE, cache: 0 }, at),
      };
    },

    clear: () =>
      queued(() => {
        last = null;
        return deps.ledger.clear();
      }),
  };
}
