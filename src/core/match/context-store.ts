// 수집한 논문 정보(컨텍스트)와 탭 계보를 storage.session에 저장·복원한다 (PLAN.md 8.1, 2.18).
// src/legacy/paper/background-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// 서비스 워커는 30초만 쉬어도 내려가며 메모리를 잃는다. 그래서 컨텍스트·팝업용 페이지 정보·탭 계보를 한 번에 쓴다.
// 지켜야 할 순서(2.12):
// - 복원은 저장본을 메모리에 합친 뒤(메모리가 우선) 논문 정보까지 되살리고 나서 탭 계보를 정리한다.
// - 쓰기(writeContextsToStorage)는 탭 계보를 정리하고, 대기 중인 디바운스 쓰기를 취소한다.
// - 디바운스 쓰기는 persistContexts를 거쳐 워커 기동 직후의 복원 보호를 받는다.
// 상태는 store 객체 하나에 담고 호출하는 쪽(팩토리 인스턴스)이 소유한다. chrome·setTimeout은 부를 때의 전역을 쓴다.
import { capContexts } from './context-cap';
import * as tabGraph from './tab-graph';
import type { TabGraph } from './tab-graph';

export const RECENT_CONTEXTS_STORAGE_KEY = 'paperRenameRecentContexts';
export const PAGE_CONTEXTS_STORAGE_KEY = 'paperRenamePageContexts';
export const TAB_GRAPH_STORAGE_KEY = 'paperRenameTabGraph';
export const TAB_GRAPH_PERSIST_DELAY_MS = 300;

export interface StoredMetadata {
  titleMain?: string;
  originalFilename?: string;
  [key: string]: unknown;
}

export interface StoredContext {
  capturedAt: number;
  pageUrl?: string;
  downloadUrl?: string;
  originalFilename?: string;
  scholarly?: boolean;
  source?: string;
  metadata?: StoredMetadata;
  [key: string]: unknown;
}

export interface ContextEntry {
  context: StoredContext;
  tabId: number;
  frameId: number;
  consumedAt?: number;
  /** 다운로드 진단용으로 마지막 선택 결과를 붙여 둔다(background의 chooseContextEntry) */
  diagnosticMatch?: { score?: number; reason?: string; itemId?: string; contextId?: string };
}

/** 저장본은 오래됐거나 손상될 수 있으므로 병합 전에 각 항목을 확인한다. */
function validStoredEntry(value: unknown): value is ContextEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<ContextEntry>;
  return (
    Number.isInteger(entry.tabId) &&
    Number.isInteger(entry.frameId) &&
    !!entry.context &&
    typeof entry.context === 'object' &&
    Number.isFinite(entry.context.capturedAt)
  );
}

export interface ContextStore {
  ttlMs: number;
  pendingContexts: ContextEntry[];
  pageContexts: ContextEntry[];
  graph: TabGraph;
  contextsRestored: boolean;
  restoreInFlight: boolean;
  restoreCallbacks: Array<() => void>;
  needsPersistAfterRestore: boolean;
  forgottenTabsDuringRestore: Set<number>;
  graphPersistTimer: ReturnType<typeof setTimeout> | null;
}

interface StorageAreaLike {
  get?(keys: string[], callback: (result: Record<string, unknown>) => void): void;
  set(items: Record<string, unknown>, callback?: () => void): void;
}

interface ChromeLike {
  runtime?: { lastError?: unknown };
  storage?: { session?: StorageAreaLike };
}

function chromeApi(): ChromeLike | null {
  return (globalThis as { chrome?: ChromeLike }).chrome ?? null;
}

function consumeLastError(): unknown {
  const api = chromeApi();
  return api && api.runtime ? api.runtime.lastError : null;
}

/** @param ttlMs 컨텍스트를 남기는 시간(논문 constants.CONTEXT_TTL_MS) */
export function createContextStore(ttlMs: number): ContextStore {
  return {
    ttlMs,
    pendingContexts: [],
    pageContexts: [],
    graph: tabGraph.createTabGraph(),
    contextsRestored: false,
    restoreInFlight: false,
    restoreCallbacks: [],
    needsPersistAfterRestore: false,
    forgottenTabsDuringRestore: new Set(),
    graphPersistTimer: null,
  };
}

/** 테스트용 초기화(_state.reset). 대기 중인 디바운스 쓰기도 취소한다. */
export function resetContextStore(store: ContextStore): void {
  store.pendingContexts = [];
  store.pageContexts = [];
  store.graph.parents = {};
  store.graph.tops = {};
  if (store.graphPersistTimer) clearTimeout(store.graphPersistTimer);
  store.graphPersistTimer = null;
  store.contextsRestored = false;
  store.restoreInFlight = false;
  store.restoreCallbacks = [];
  store.needsPersistAfterRestore = false;
  store.forgottenTabsDuringRestore = new Set();
}

// storage.session(브라우저를 닫으면 사라짐, 디스크에 남지 않음)에만 둔다. MV3에는 session이 항상 있으므로
// 디스크(local)로 폴백하지 않는다(2.12, PLAN.md S11). session이 없으면 메모리에만 둔다.
export function contextArea(): StorageAreaLike | null {
  const api = chromeApi();
  const session = (api && api.storage && api.storage.session) as Partial<StorageAreaLike> | undefined;
  return session && session.set ? (session as StorageAreaLike) : null;
}

export function cleanupContexts(store: ContextStore, now: unknown): void {
  const currentTime = Number(now) || Date.now();
  store.pendingContexts = store.pendingContexts.filter(
    (entry) => entry && entry.context && currentTime - entry.context.capturedAt < store.ttlMs,
  );
  // B10(PLAN.md 8절): 전체 30개 대신 탭마다 30개, 전체 200개.
  store.pendingContexts = capContexts(store.pendingContexts);
}

/** 논문 정보가 있는 탭 ID들(탭 계보 정리의 기준, 2.12) */
export function contextTabIds(store: ContextStore): Set<number> {
  const ids = new Set<number>();
  for (const entry of store.pendingContexts.concat(store.pageContexts)) {
    if (entry && tabGraph.validTabId(entry.tabId)) ids.add(entry.tabId);
  }
  return ids;
}

export function pruneStoreGraph(store: ContextStore, now: unknown): void {
  tabGraph.pruneTabGraph(store.graph, Number(now) || Date.now(), contextTabIds(store));
}

export function writeContextsToStorage(store: ContextStore): void {
  const area = contextArea();
  if (!area) {
    return;
  }
  if (store.graphPersistTimer) {
    clearTimeout(store.graphPersistTimer);
    store.graphPersistTimer = null;
  }
  pruneStoreGraph(store, Date.now());
  area.set(
    {
      [RECENT_CONTEXTS_STORAGE_KEY]: store.pendingContexts,
      [PAGE_CONTEXTS_STORAGE_KEY]: store.pageContexts,
      [TAB_GRAPH_STORAGE_KEY]: tabGraph.graphForStorage(store.graph),
    },
    () => {
      consumeLastError();
    },
  );
}

export function persistContexts(store: ContextStore): void {
  const area = contextArea();
  if (!area) {
    return;
  }
  // 서비스 워커가 막 깨어나 비동기 복원(restoreContexts)이 끝나기 전에 빈 메모리 상태로
  // 덮어쓰면 기존 탭들의 서지 컨텍스트와 탭 계보가 유실된다. 복원 완료 뒤에 병합 저장한다.
  if (!store.contextsRestored && typeof area.get === 'function') {
    store.needsPersistAfterRestore = true;
    restoreContexts(store);
    return;
  }
  writeContextsToStorage(store);
}

// 2.12(PLAN.md S11): 탭이 열리거나 주소가 바뀔 때마다 전체 상태를 다시 쓰지 않는다. 탭 계보만 바뀐 것은
// 잠깐 모았다가 한 번 쓴다. 논문 정보·팝업 정보·탭 닫힘은 바로 쓰고, 그때 탭 계보도 함께 쓰이므로 대기 중인 쓰기는 취소한다.
// 저장은 persistContexts를 거쳐 워커 기동 직후의 복원 보호를 그대로 받는다.
export function persistTabGraphSoon(store: ContextStore): void {
  if (store.graphPersistTimer) return;
  store.graphPersistTimer = setTimeout(() => {
    store.graphPersistTimer = null;
    persistContexts(store);
  }, TAB_GRAPH_PERSIST_DELAY_MS);
}

export function applyTabRemovalToState(store: ContextStore, tabId: number): void {
  const hasLiveChild = tabGraph.removeTab(store.graph, tabId);
  if (!hasLiveChild) {
    store.pendingContexts = store.pendingContexts.filter((entry) => !entry || entry.tabId !== tabId);
  }
  store.pageContexts = store.pageContexts.filter((entry) => !entry || entry.tabId !== tabId);
}

export function restoreContexts(store: ContextStore, callback?: () => void): void {
  const done = typeof callback === 'function' ? callback : () => {};
  const area = contextArea();
  if (!area || typeof area.get !== 'function') {
    store.contextsRestored = true;
    done();
    return;
  }
  store.restoreCallbacks.push(done);
  if (store.restoreInFlight) {
    return;
  }
  store.restoreInFlight = true;
  let settled = false;
  const fail = () => {
    settled = true;
    store.restoreInFlight = false;
    const callbacks = store.restoreCallbacks.splice(0);
    callbacks.forEach((fn) => fn());
  };
  try {
    area.get([RECENT_CONTEXTS_STORAGE_KEY, PAGE_CONTEXTS_STORAGE_KEY, TAB_GRAPH_STORAGE_KEY], (result) => {
      if (settled) return;
      if (consumeLastError()) {
        // 읽지 못한 저장본에 빈 메모리를 덮어쓰지 않는다. 다음 저장 요청에서 복원을 다시 시도한다.
        fail();
        return;
      }
      settled = true;
      const storedGraph = result && result[TAB_GRAPH_STORAGE_KEY];
      if (storedGraph && typeof storedGraph === 'object') {
        // 메모리에 있는 최신 관계가 저장본보다 우선한다.
        tabGraph.mergeStoredGraph(store.graph, storedGraph);
        // 2.10b 전 저장본의 graph.navigations(webNavigation 이동 기록)는 읽지 않는다. 다음 저장 때 사라진다.
        // 정리(pruneTabGraph)는 아래에서 논문 정보까지 되살린 뒤에 한다. 관련 여부를 논문 정보로 보기 때문이다.
      }
      const stored = (
        result && Array.isArray(result[RECENT_CONTEXTS_STORAGE_KEY]) ? result[RECENT_CONTEXTS_STORAGE_KEY] : []
      ).filter(validStoredEntry);
      if (stored.length) {
        const key = (entry: ContextEntry) =>
          JSON.stringify([
            entry.tabId,
            entry.frameId,
            entry.context && entry.context.pageUrl,
            entry.context && entry.context.downloadUrl,
            entry.context && entry.context.capturedAt,
          ]);
        store.pendingContexts = capContexts(
          Array.from(new Map(stored.concat(store.pendingContexts).map((entry) => [key(entry), entry])).values()),
        );
      }
      const storedPages = (
        result && Array.isArray(result[PAGE_CONTEXTS_STORAGE_KEY]) ? result[PAGE_CONTEXTS_STORAGE_KEY] : []
      ).filter(validStoredEntry);
      store.pageContexts = capContexts(
        Array.from(
          new Map(
            storedPages.concat(store.pageContexts).map((entry) => [`${entry.tabId}:${entry.frameId}`, entry]),
          ).values(),
        ),
      );
      if (store.forgottenTabsDuringRestore.size) {
        store.forgottenTabsDuringRestore.forEach((tabId) => applyTabRemovalToState(store, tabId));
        store.forgottenTabsDuringRestore.clear();
      }
      cleanupContexts(store, Date.now());
      store.pageContexts = store.pageContexts.filter(
        (entry) => entry.context && Date.now() - entry.context.capturedAt < store.ttlMs,
      );
      pruneStoreGraph(store, Date.now());
      store.contextsRestored = true;
      store.restoreInFlight = false;
      if (store.needsPersistAfterRestore) {
        store.needsPersistAfterRestore = false;
        writeContextsToStorage(store);
      }
      const callbacks = store.restoreCallbacks.splice(0);
      callbacks.forEach((fn) => fn());
    });
  } catch (error) {
    if (settled) throw error;
    fail();
  }
}
