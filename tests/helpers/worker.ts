// 원본 tests/helpers/chrome.cjs를 옮긴 테스트 헬퍼. 콜백식 chrome 모의 객체 위에서 통합 서비스 워커를 띄운다.
// 4.14: @ts-nocheck를 떼고 타입을 붙였다. 메시지 응답·저장값·제안 이름은 테스트마다 모양이 달라 Loose로 둔다.
// 원본과 다른 점:
// - vm·importScripts 대신 globalThis.chrome을 모의 객체로 바꾸고 src/core/background/start.ts로 배선한다
// - storage의 sync·local·session을 서로 다른 저장소로 둔다(원본은 하나였다). data 시드는 키 이름으로 영역을 고른다
// - 확장 간 메시지(공존 프로토콜)는 없어졌으므로 runtime.sendMessage(외부)를 기록만 한다
// - 타이머는 전역 setTimeout을 잠시 바꿔 추적하고 dispose에서 모두 지운다
import { vi } from 'vitest';
import { createActionState, startBackground } from '../../src/core/background/start';
import { createVaultBackground, type VaultBackgroundApi } from '../../src/core/background/vault-background';
import { createPaperBackground } from '../../src/core/background/paper-background';
import { createReportBackground } from '../../src/core/background/report-background';
import type { MessageSide } from '../../src/core/background/start';

/** 테스트가 읽는 모양이 제각각인 값(메시지 응답, 저장값, 다운로드 제안, 리스너 인자) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 위 이유. 모의 객체 경계에서만 쓴다.
export type Loose = any;
type Listener = (...args: Loose[]) => Loose;
type Store = Record<string, Loose>;
type AreaName = 'sync' | 'local' | 'session';
type Callback = (value?: Loose) => void;

export interface WorkerOptions {
  /** 저장소 시드(키 이름으로 영역을 고른다). 이전 워커의 data를 넘기면 재시작 흉내다 */
  data?: Store;
  id?: string;
  tabs?: Loose[];
  tabMessage?: (tabId: Loose, payload: Loose, options?: Loose) => Loose;
  hangStorage?: boolean;
  hangSession?: boolean;
  asyncStorage?: boolean;
  noSession?: boolean;
  fastTimeouts?: boolean;
  /** 5.1: LLM 쪽(llm-status·llm-run)을 넣는다. 없으면 엔트리포인트처럼 받지 않는다 */
  llm?: MessageSide;
  /**
   * 5.8: 키 보관소(llm-vault-*)를 넣는다. accessLevel: storage.local.setAccessLevel이 성공(ok)·실패(fail)·없음(missing).
   * iterations: PBKDF2 반복 횟수(시험용으로 낮춘다)
   */
  vault?: { accessLevel?: 'ok' | 'fail' | 'missing'; iterations?: number };
}

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

const SYNC_KEYS = new Set([
  'paperRenameSettings',
  'paperRenameCustomPresets',
  'archReportSettings',
  'allowedSites',
  'settings',
  'presetIndex',
]);
const SESSION_KEYS = new Set([
  'paperRenameRecentContexts',
  'paperRenamePageContexts',
  'paperRenameTabGraph',
  'archReportDownloadState',
  'paperRenameUserEdits',
  'paperRenameLlmEstimates',
  // 5.8: 복호화한 키(세션 전용). 재시작 흉내에서 local로 가지 않게
  'vaultUnlocked',
]);
function areaFor(key: string): AreaName {
  if (SYNC_KEYS.has(key) || String(key).startsWith('preset:')) return 'sync';
  if (SESSION_KEYS.has(key) || String(key).startsWith('reportMetadata_')) return 'session';
  return 'local';
}

function event() {
  const listeners: Listener[] = [];
  return {
    listeners,
    addListener(fn: Listener) {
      listeners.push(fn);
    },
    hasListener(fn: Listener) {
      return listeners.includes(fn);
    },
    removeListener(fn: Listener) {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
}

let active: { dispose(): void } | null = null;

export type Worker = ReturnType<typeof createWorker>;

export function createWorker(options: WorkerOptions = {}) {
  // 재시작 흉내: 이전 워커의 data(Proxy)를 평범한 객체로 바꾼 뒤 이전 워커를 정리한다.
  const data0 = options.data;
  const seed: Store = data0 ? Object.fromEntries((Reflect.ownKeys(data0) as string[]).map((k) => [k, data0[k]])) : {};
  if (active) active.dispose();
  const stores: Record<AreaName, Store> = { sync: {}, local: {}, session: {} };
  for (const [key, value] of Object.entries(structuredClone(seed))) stores[areaFor(key)][key] = value;
  const warnings: Loose[][] = [];
  const badges: string[] = [];
  const external: Loose[][] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  // storage.set 호출마다 쓴 키 목록(2.12 디바운스 확인용)
  const setCalls: string[][] = [];
  // 5.8: setAccessLevel 호출·알람
  const accessLevelCalls: Loose[] = [];
  const alarms = new Map<string, Loose>();
  const alarmListeners: Array<(alarm: { name: string }) => void> = [];

  const makeArea = (store: Store, name?: AreaName) => ({
    get(key: string | string[] | null | undefined, cb: Callback) {
      if (options.hangStorage) return;
      // options.hangSession: session 읽기만 응답하지 않는다(2.15: OFF일 때 session을 기다리지 않는지 본다)
      if (options.hangSession && name === 'session') return;
      const keys = key === null || key === undefined ? Object.keys(store) : ([] as string[]).concat(key);
      const snapshot = Object.fromEntries(keys.map((k) => [k, structuredClone(store[k])]));
      if (options.asyncStorage) setTimeout(() => cb(snapshot), 10);
      else cb(snapshot);
    },
    set(values: Store, cb?: Callback) {
      setCalls.push(Object.keys(values));
      const copy = structuredClone(values);
      if (options.asyncStorage)
        setTimeout(() => {
          Object.assign(store, copy);
          cb?.();
        }, 5);
      else {
        Object.assign(store, copy);
        cb?.();
      }
    },
    remove(key: string | string[], cb?: Callback) {
      for (const k of ([] as string[]).concat(key)) delete store[k];
      cb?.();
    },
  });

  const chrome = {
    runtime: {
      id: options.id || 'random-unpacked-id',
      lastError: undefined as Loose,
      onInstalled: event(),
      onStartup: event(),
      onMessage: event(),
      onMessageExternal: event(),
      openOptionsPage() {},
      sendMessage(...args: Loose[]) {
        external.push(args);
      },
    },
    alarms: {
      create(name: string, info: Loose) {
        alarms.set(name, info);
      },
      clear(name: string, cb?: (cleared: boolean) => void) {
        const had = alarms.delete(name);
        cb?.(had);
        return Promise.resolve(had);
      },
      onAlarm: { addListener: (fn: (alarm: { name: string }) => void) => alarmListeners.push(fn) },
    },
    storage: {
      sync: makeArea(stores.sync),
      local: {
        ...makeArea(stores.local),
        ...(options.vault && options.vault.accessLevel !== 'missing'
          ? {
              setAccessLevel: (value: Loose) => {
                accessLevelCalls.push(value);
                return options.vault?.accessLevel === 'fail'
                  ? Promise.reject(new Error('unsupported'))
                  : Promise.resolve();
              },
            }
          : {}),
      },
      // options.noSession: storage.session이 없는 환경(2.12에서 local 폴백을 지웠는지 확인한다)
      ...(options.noSession ? {} : { session: makeArea(stores.session, 'session') }),
      onChanged: event(),
    },
    action: {
      onClicked: event(),
      setBadgeText(v: { text: string }) {
        badges.push(v.text);
      },
      setBadgeBackgroundColor() {},
      setTitle() {},
    },
    tabs: {
      onCreated: event(),
      onRemoved: event(),
      onUpdated: event(),
      query(_: Loose, cb: Callback) {
        cb(options.tabs || [{ id: 22, windowId: 1 }]);
      },
      sendMessage(...args: Loose[]) {
        // options.tabMessage(tabId, payload, options)가 주어지면 그 값을 콘텐츠 스크립트의 응답으로 쓴다.
        const response = options.tabMessage ? options.tabMessage(args[0], args[1], args[2]) : {};
        args.at(-1)?.(response);
      },
    },
    windows: {
      getLastFocused(_: Loose, cb: Callback) {
        cb({ id: 1 });
      },
    },
    downloads: {
      onCreated: event(),
      onChanged: event(),
      onDeterminingFilename: event(),
      search(_: Loose, cb: Callback) {
        cb([]);
      },
    },
  };

  vi.stubGlobal('chrome', chrome);
  vi.stubGlobal('setTimeout', (fn: (...a: Loose[]) => void, ms?: number, ...args: Loose[]) => {
    const t = realSetTimeout(fn, options.fastTimeouts ? Math.min(ms || 0, 30) : ms, ...args);
    timers.add(t);
    return t;
  });
  vi.stubGlobal('clearTimeout', (t: ReturnType<typeof setTimeout>) => {
    timers.delete(t);
    realClearTimeout(t);
  });
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation((...args) => warnings.push(args));
  const errorSpy = vi.spyOn(console, 'error').mockImplementation((...args) => warnings.push(args));

  const actionState = createActionState(chrome);
  const paper = createPaperBackground({ onEnabledChange: (enabled) => actionState.report('paper', enabled) });
  const report = createReportBackground({ onEnabledChange: (enabled) => actionState.report('report', enabled) });
  const vaultSide = options.vault
    ? createVaultBackground(chrome as unknown as VaultBackgroundApi, { iterations: options.vault.iterations ?? 1000 })
    : undefined;
  const llmSide: MessageSide | undefined =
    options.llm ??
    (vaultSide
      ? {
          onMessage: (m: unknown, _s: unknown, r: (v?: unknown) => void) => vaultSide.onMessage(m as Loose, r) === true,
        }
      : undefined);
  startBackground(chrome, { paper, report, ...(llmSide ? { llm: llmSide } : {}) });

  // 실제 크롬의 발신자 모양을 채운다(PLAN.md S9의 관문이 본다).
  // - 콘텐츠 메시지: 같은 확장 ID, 탭, 그리고 프레임 주소 = 페이로드가 밝힌 페이지 주소(콘텐츠 스크립트는 자기 위치를 보낸다)
  // - 팝업·진단 메시지(탭 없음): 확장 페이지 주소
  // 테스트가 sender를 직접 주면 빠진 필드만 채운다(공격 시나리오는 url을 직접 준다).
  const EXTENSION_PAGE_TYPES = new Set([
    'llm-status',
    'llm-run',
    'paper-rename-get-tab-page-info',
    'paper-rename-set-user-edits',
    'paper-rename-set-llm-estimate',
    'paper-rename-get-llm-estimate',
    'paper-rename-get-download-diagnostics',
    'paper-rename-clear-download-diagnostics',
    'paper-rename-set-download-diagnostics-enabled',
  ]);
  const claimedPageUrl = (payload: Loose): string | undefined =>
    (payload &&
      ((payload.context && payload.context.pageUrl) ||
        payload.pageUrl ||
        (payload.metadata && payload.metadata.url))) ||
    undefined;
  const fillSender = (payload: Loose, sender: Loose) => {
    const extensionPage =
      payload && (EXTENSION_PAGE_TYPES.has(payload.type) || String(payload.type).startsWith('llm-vault-'));
    if (extensionPage && (!sender || !sender.tab)) {
      return {
        id: chrome.runtime.id,
        url: `chrome-extension://${chrome.runtime.id}/popup.html`,
        ...(sender || {}),
      };
    }
    const base = sender || { tab: { id: 22 }, frameId: 0 };
    return { id: chrome.runtime.id, url: claimedPageUrl(payload), ...base };
  };
  const message = (payload: Loose, rawSender?: Loose): Loose => {
    const sender = fillSender(payload, rawSender);
    let response: Loose;
    chrome.runtime.onMessage.listeners.forEach((fn) =>
      fn(payload, sender, (value: Loose) => {
        response = value;
      }),
    );
    return response;
  };
  const download = (item: Loose): Promise<Loose[]> =>
    Promise.all(
      chrome.downloads.onDeterminingFilename.listeners.slice().map(
        (fn) =>
          new Promise<Loose>((resolve, reject) => {
            let called = false;
            const watchdog = realSetTimeout(() => reject(new Error('Download listener did not settle')), 8000);
            const suggest = (value?: Loose) => {
              if (called) throw new Error('suggest called twice');
              called = true;
              realClearTimeout(watchdog);
              resolve(value);
            };
            try {
              const result = fn(item, suggest);
              if (!called && result !== true) suggest();
            } catch (error) {
              realClearTimeout(watchdog);
              reject(error);
            }
          }),
      ),
    );
  // 원본 테스트는 worker.data로 저장소를 읽고, 재시작 워커에 그대로 넘겼다. 세 영역을 합친 읽기 전용 모습을 준다.
  const data: Store = new Proxy({} as Store, {
    get: (_t, key: string) => stores.sync[key] ?? stores.session[key] ?? stores.local[key],
    ownKeys: () => [
      ...new Set([...Object.keys(stores.sync), ...Object.keys(stores.session), ...Object.keys(stores.local)]),
    ],
    getOwnPropertyDescriptor: (_t, key: string) => ({
      enumerable: true,
      configurable: true,
      value: stores.sync[key] ?? stores.session[key] ?? stores.local[key],
    }),
  });
  const worker = {
    chrome,
    stores,
    setCalls,
    data,
    warnings,
    badges,
    // 5.8
    vault: vaultSide,
    accessLevelCalls,
    alarms,
    fireAlarm: (name: string) => alarmListeners.forEach((fn) => fn({ name })),
    external,
    paper,
    report,
    message,
    download,
    dispose() {
      timers.forEach((t) => realClearTimeout(t));
      timers.clear();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
      vi.unstubAllGlobals();
      if (active === worker) active = null;
    },
  };
  active = worker;
  return worker;
}
