import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanupContexts,
  contextTabIds,
  createContextStore,
  PAGE_CONTEXTS_STORAGE_KEY,
  RECENT_CONTEXTS_STORAGE_KEY,
  restoreContexts,
  type ContextEntry,
  writeContextsToStorage,
} from './context-store';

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
