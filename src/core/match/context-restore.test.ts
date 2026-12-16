import { afterEach, expect, it, vi } from 'vitest';
import {
  applyTabRemovalToState,
  cleanupContexts,
  contextTabIds,
  createContextStore,
  PAGE_CONTEXTS_STORAGE_KEY,
  persistContexts,
  pruneStoreGraph,
  RECENT_CONTEXTS_STORAGE_KEY,
  restoreContexts,
  type ContextEntry,
  writeContextsToStorage,
} from './context-store';
import { recordTabParent } from './tab-graph';

afterEach(() => vi.unstubAllGlobals());

it('세션 저장소가 없으면 메모리 상태로 계속 실행한다', () => {
  vi.stubGlobal('chrome', undefined);
  const store = createContextStore(60_000);
  const done = vi.fn();
  restoreContexts(store, done);
  expect(store.contextsRestored).toBe(true);
  expect(done).toHaveBeenCalledOnce();
  expect(() => writeContextsToStorage(store)).not.toThrow();
});

it('복원 요청이 겹치면 저장소는 한 번만 읽고 모든 대기자에게 병합된 결과를 알린다', () => {
  let finish!: (data: Record<string, unknown>) => void;
  const area = {
    get: vi.fn((_keys, callback) => {
      finish = callback;
    }),
    set: vi.fn(),
  };
  vi.stubGlobal('chrome', { storage: { session: area } });
  const store = createContextStore(60_000);
  const seen: number[][] = [];
  restoreContexts(store, () => seen.push(store.pendingContexts.map((entry) => entry.tabId)));
  restoreContexts(store, () => seen.push(store.pendingContexts.map((entry) => entry.tabId)));
  const capturedAt = Date.now();
  store.pendingContexts.push({ tabId: 2, frameId: 0, context: { capturedAt } });
  finish({ [RECENT_CONTEXTS_STORAGE_KEY]: [{ tabId: 1, frameId: 0, context: { capturedAt } }] });
  expect(area.get).toHaveBeenCalledOnce();
  expect(seen).toEqual([
    [1, 2],
    [1, 2],
  ]);
  expect(store.restoreInFlight).toBe(false);
});

it('저장소가 복원 콜백을 중복 호출해도 처음 결과만 반영하고 한 번 알린다', () => {
  const capturedAt = Date.now();
  const first = { tabId: 1, frameId: 0, context: { capturedAt } };
  const second = { tabId: 2, frameId: 0, context: { capturedAt } };
  const area = {
    get: vi.fn((_keys, callback) => {
      callback({ [RECENT_CONTEXTS_STORAGE_KEY]: [first] });
      callback({ [RECENT_CONTEXTS_STORAGE_KEY]: [second] });
    }),
    set: vi.fn(),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session: area } });
  const store = createContextStore(60_000);
  const done = vi.fn();
  restoreContexts(store, done);
  expect(done).toHaveBeenCalledOnce();
  expect(store.pendingContexts).toEqual([first]);
  expect(store.restoreInFlight).toBe(false);
});

it('복원 완료 후 발생한 예외는 실패로 다시 완료하지 않고 그대로 전달한다', () => {
  const area = {
    get: vi.fn((_keys, callback) => {
      callback({});
      throw new Error('after callback');
    }),
    set: vi.fn(),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session: area } });
  const store = createContextStore(60_000);
  const done = vi.fn();
  expect(() => restoreContexts(store, done)).toThrow('after callback');
  expect(done).toHaveBeenCalledOnce();
  expect(store.contextsRestored).toBe(true);
  expect(store.restoreInFlight).toBe(false);
});

it('저장소 읽기에 실패하면 기존 저장본을 덮어쓰지 않고 다음 저장 때 다시 복원한다', () => {
  let fail = true;
  const capturedAt = Date.now();
  const stored = { tabId: 1, frameId: 0, context: { capturedAt } };
  const runtime: { lastError?: Error } = {};
  const area = {
    get: vi.fn((_keys, callback) => {
      runtime.lastError = fail ? new Error('storage unavailable') : undefined;
      callback(fail ? {} : { [RECENT_CONTEXTS_STORAGE_KEY]: [stored] });
      runtime.lastError = undefined;
    }),
    set: vi.fn(),
  };
  vi.stubGlobal('chrome', { runtime, storage: { session: area } });
  const store = createContextStore(60_000);
  persistContexts(store);
  expect(area.set).not.toHaveBeenCalled();
  expect(store.contextsRestored).toBe(false);
  expect(store.restoreInFlight).toBe(false);
  fail = false;
  persistContexts(store);
  expect(area.get).toHaveBeenCalledTimes(2);
  expect(store.pendingContexts).toEqual([stored]);
  expect(area.set).toHaveBeenCalledOnce();
});

it('기한이 지난 항목과 잘못된 항목을 정리하고 유효한 탭 ID만 계보에 유지한다', () => {
  const store = createContextStore(1000);
  store.pendingContexts = [
    null,
    { tabId: 1, frameId: 0, context: { capturedAt: 1000 } },
    { tabId: 2, frameId: 0, context: { capturedAt: 2500 } },
  ] as unknown as ContextEntry[];
  store.pageContexts = [null, { tabId: -1, frameId: 0, context: { capturedAt: 2500 } }] as unknown as ContextEntry[];
  cleanupContexts(store, 3000);
  expect(store.pendingContexts.map((entry) => entry.tabId)).toEqual([2]);
  expect([...contextTabIds(store)]).toEqual([2]);
});

it('시간이 주어지지 않으면 현재 시각으로 만료된 정보와 오래된 계보를 정리한다', () => {
  const store = createContextStore(1000);
  store.pendingContexts = [
    { tabId: 1, frameId: 0, context: { capturedAt: Date.now() - 2000 } },
    { tabId: 2, frameId: 0, context: { capturedAt: Date.now() } },
  ];
  recordTabParent(store.graph, 3, 1, Date.now() - 3 * 60 * 60 * 1000);
  cleanupContexts(store, undefined);
  pruneStoreGraph(store, undefined);
  expect(store.pendingContexts.map((entry) => entry.tabId)).toEqual([2]);
  expect(store.graph.parents).toEqual({});
});

it('부모 탭이 닫혀도 자식 탭이 남아 있으면 다운로드에 필요한 부모 문맥을 보존한다', () => {
  const store = createContextStore(60_000);
  const parent = { tabId: 1, frameId: 0, context: { capturedAt: Date.now() } };
  const child = { tabId: 2, frameId: 0, context: { capturedAt: Date.now() } };
  store.pendingContexts = [parent, child];
  store.pageContexts = [parent, child];
  recordTabParent(store.graph, 2, 1, Date.now());
  applyTabRemovalToState(store, 1);
  expect(store.pendingContexts).toEqual([parent, child]);
  expect(store.pageContexts).toEqual([child]);
});

it('복원 중 닫힌 탭의 저장된 정보는 되살리지 않고 다른 탭의 정보는 보존한다', () => {
  let finish!: (data: Record<string, unknown>) => void;
  const area = {
    get: vi.fn((_keys, callback) => {
      finish = callback;
    }),
    set: vi.fn(),
  };
  vi.stubGlobal('chrome', { storage: { session: area } });
  const store = createContextStore(60_000);
  const done = vi.fn();
  restoreContexts(store, done);
  store.forgottenTabsDuringRestore.add(1);
  const capturedAt = Date.now();
  const closed = { tabId: 1, frameId: 0, context: { capturedAt, pageUrl: 'https://one.example/' } };
  const kept = { tabId: 2, frameId: 0, context: { capturedAt, pageUrl: 'https://two.example/' } };
  finish({ [RECENT_CONTEXTS_STORAGE_KEY]: [closed, kept], [PAGE_CONTEXTS_STORAGE_KEY]: [closed, kept] });
  expect(store.pendingContexts).toEqual([kept]);
  expect(store.pageContexts).toEqual([kept]);
  expect(store.forgottenTabsDuringRestore.size).toBe(0);
  expect(done).toHaveBeenCalledOnce();
});

it('저장된 목록에 손상된 항목이 섞여도 유효한 문맥을 복원하고 대기자를 깨운다', () => {
  const capturedAt = Date.now();
  const valid = { tabId: 2, frameId: 0, context: { capturedAt } };
  const area = {
    get: vi.fn((_keys, callback) =>
      callback({
        [RECENT_CONTEXTS_STORAGE_KEY]: [
          null,
          { tabId: 1, frameId: 0, context: null },
          { tabId: '1', frameId: 0, context: { capturedAt } },
          { tabId: 1, frameId: '0', context: { capturedAt } },
          { tabId: 1, frameId: 0, context: { capturedAt: 'unknown' } },
          valid,
        ],
        [PAGE_CONTEXTS_STORAGE_KEY]: [null, { tabId: 1, frameId: 0, context: null }, valid],
      }),
    ),
    set: vi.fn(),
  };
  vi.stubGlobal('chrome', { storage: { session: area } });
  const store = createContextStore(60_000);
  const done = vi.fn();
  expect(() => restoreContexts(store, done)).not.toThrow();
  expect(done).toHaveBeenCalledOnce();
  expect(store.pendingContexts).toEqual([valid]);
  expect(store.pageContexts).toEqual([valid]);
});
