import { afterEach, expect, it, vi } from 'vitest';
import {
  createContextStore,
  PAGE_CONTEXTS_STORAGE_KEY,
  RECENT_CONTEXTS_STORAGE_KEY,
  restoreContexts,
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
