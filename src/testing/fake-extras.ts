// WXT 가짜 브라우저(@webext-core/fake-browser)에 없는 API를 보충한다.
// 구현돼 있는 것: storage(영역별 분리), runtime 메시지, tabs, windows, webNavigation(리스너만), action 일부.
// 없는 것: downloads, scripting, permissions. 이 파일이 셋을 채운다(scripting·permissions는 2.10, PLAN.md 6.6).
import { vi, type Mock } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';

type Listener<A extends unknown[], R> = (...args: A) => R;

/** addListener/removeListener/hasListener와 테스트용 trigger를 가진 이벤트. */
export interface FakeEvent<A extends unknown[], R = unknown> {
  addListener(fn: Listener<A, R>): void;
  removeListener(fn: Listener<A, R>): void;
  hasListener(fn: Listener<A, R>): boolean;
  hasListeners(): boolean;
  /** 등록된 리스너를 모두 부르고 반환값을 모은다. */
  trigger(...args: A): R[];
  listeners(): Listener<A, R>[];
}

export function createFakeEvent<A extends unknown[], R = unknown>(): FakeEvent<A, R> {
  const set = new Set<Listener<A, R>>();
  return {
    addListener: (fn) => void set.add(fn),
    removeListener: (fn) => void set.delete(fn),
    hasListener: (fn) => set.has(fn),
    hasListeners: () => set.size > 0,
    trigger: (...args) => [...set].map((fn) => fn(...args)),
    listeners: () => [...set],
  };
}

export interface FilenameSuggestion {
  filename: string;
  conflictAction?: 'uniquify' | 'overwrite' | 'prompt';
}

/** onDeterminingFilename 리스너의 suggest 인자. 인자 없이 부르면 "제안 없음"이다. */
type Suggest = (suggestion?: FilenameSuggestion) => void;
type DeterminingListener = (item: Browser.downloads.DownloadItem, suggest: Suggest) => boolean | void;

export interface FakeDownloads {
  onDeterminingFilename: FakeEvent<[Browser.downloads.DownloadItem, Suggest], boolean | void>;
  onCreated: FakeEvent<[Browser.downloads.DownloadItem]>;
  onChanged: FakeEvent<[Browser.downloads.DownloadDelta]>;
  download: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  erase: ReturnType<typeof vi.fn>;
  removeFile: ReturnType<typeof vi.fn>;
  search: ReturnType<typeof vi.fn>;
}

let downloads: FakeDownloads;

type Origins = { origins?: string[] };
export interface FakeRegisteredScript {
  id: string;
  matches?: string[];
  js?: string[];
  [key: string]: unknown;
}

/** 권한: granted에 든 패턴만 가진 것으로 본다. grant/revoke는 사용자가 허용 창·크롬 설정에서 한 일을 흉내 낸다. */
export interface FakePermissions {
  granted: Set<string>;
  contains: (p: Origins) => Promise<boolean>;
  request: Mock<(p: Origins) => Promise<boolean>>;
  remove: Mock<(p: Origins) => Promise<boolean>>;
  onAdded: FakeEvent<[Origins]>;
  onRemoved: FakeEvent<[Origins]>;
  grant(origins: string[]): void;
  revoke(origins: string[]): void;
}

/** 스크립트 등록: 크롬처럼 같은 ID를 두 번 등록하면 거절한다. */
export interface FakeScripting {
  registered: Map<string, FakeRegisteredScript>;
  getRegisteredContentScripts: (filter?: { ids?: string[] }) => Promise<FakeRegisteredScript[]>;
  registerContentScripts: Mock<(scripts: FakeRegisteredScript[]) => Promise<void>>;
  unregisterContentScripts: Mock<(filter?: { ids?: string[] }) => Promise<void>>;
  executeScript: Mock<() => Promise<never[]>>;
}

let permissions: FakePermissions;
let scripting: FakeScripting;

function createFakePermissions(): FakePermissions {
  const granted = new Set<string>();
  const onAdded = createFakeEvent<[Origins]>();
  const onRemoved = createFakeEvent<[Origins]>();
  const fake: FakePermissions = {
    granted,
    contains: async ({ origins = [] }) => origins.every((o) => granted.has(o)),
    request: vi.fn(async ({ origins = [] }: Origins) => {
      fake.grant(origins);
      return true;
    }),
    remove: vi.fn(async ({ origins = [] }: Origins) => {
      fake.revoke(origins);
      return true;
    }),
    onAdded,
    onRemoved,
    grant(origins) {
      const added = origins.filter((o) => !granted.has(o));
      added.forEach((o) => granted.add(o));
      if (added.length) onAdded.trigger({ origins: added });
    },
    revoke(origins) {
      const removed = origins.filter((o) => granted.has(o));
      removed.forEach((o) => granted.delete(o));
      if (removed.length) onRemoved.trigger({ origins: removed });
    },
  };
  return fake;
}

function createFakeScripting(): FakeScripting {
  const registered = new Map<string, FakeRegisteredScript>();
  return {
    registered,
    getRegisteredContentScripts: async (filter) =>
      [...registered.values()].filter((s) => !filter?.ids || filter.ids.includes(s.id)).map((s) => ({ ...s })),
    registerContentScripts: vi.fn(async (scripts: FakeRegisteredScript[]) => {
      const dup = scripts.find((s) => registered.has(s.id));
      if (dup) throw new Error(`Duplicate script ID '${dup.id}'`);
      scripts.forEach((s) => registered.set(s.id, { ...s }));
    }),
    unregisterContentScripts: vi.fn(async (filter?: { ids?: string[] }) => {
      for (const id of filter?.ids ?? [...registered.keys()]) registered.delete(id);
    }),
    executeScript: vi.fn(async () => []),
  };
}

export function fakePermissions(): FakePermissions {
  return permissions;
}

export function fakeScripting(): FakeScripting {
  return scripting;
}

export function installFakeExtras(): void {
  downloads = {
    onDeterminingFilename: createFakeEvent(),
    onCreated: createFakeEvent(),
    onChanged: createFakeEvent(),
    download: vi.fn(async () => 1),
    cancel: vi.fn(async () => undefined),
    erase: vi.fn(async () => []),
    removeFile: vi.fn(async () => undefined),
    search: vi.fn(async () => []),
  };
  (fakeBrowser as unknown as { downloads: FakeDownloads }).downloads = downloads;
  permissions = createFakePermissions();
  scripting = createFakeScripting();
  Object.assign(fakeBrowser as unknown as Record<string, unknown>, { permissions, scripting });
  setPlatform('Win32');
}

export function fakeDownloads(): FakeDownloads {
  return downloads;
}

/** 다운로드 항목의 기본값. 테스트에서 필요한 필드만 덮어쓴다. */
export function downloadItem(overrides: Partial<Browser.downloads.DownloadItem> = {}): Browser.downloads.DownloadItem {
  return {
    id: 1,
    url: 'https://example.test/file.pdf',
    finalUrl: 'https://example.test/file.pdf',
    referrer: '',
    filename: '',
    mime: 'application/pdf',
    incognito: false,
    danger: 'safe',
    state: 'in_progress',
    paused: false,
    canResume: false,
    exists: true,
    bytesReceived: 0,
    totalBytes: 0,
    fileSize: 0,
    startTime: new Date(0).toISOString(),
    ...overrides,
  } as Browser.downloads.DownloadItem;
}

export interface DeterminingResult {
  /** 리스너가 suggest에 넘긴 값. 인자 없이 불렀으면 undefined. */
  suggestion: FilenameSuggestion | undefined;
  /** 정해진 시간 안에 suggest가 불리지 않았으면 true. */
  timedOut: boolean;
}

/**
 * onDeterminingFilename을 발생시키고 suggest에 전달된 값을 돌려준다.
 * 리스너가 하나라고 가정한다(통합 확장은 리스너를 하나만 둔다).
 */
export function emitDetermining(item: Browser.downloads.DownloadItem, timeoutMs = 10_000): Promise<DeterminingResult> {
  const listeners = downloads.onDeterminingFilename.listeners() as DeterminingListener[];
  if (listeners.length !== 1) {
    throw new Error(`onDeterminingFilename 리스너가 ${listeners.length}개다. 1개여야 한다.`);
  }
  const listener = listeners[0]!;
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ suggestion: undefined, timedOut: true });
      }
    }, timeoutMs);
    listener(item, (suggestion) => {
      if (settled) throw new Error('suggest가 두 번 불렸다.');
      settled = true;
      clearTimeout(timer);
      resolve({ suggestion, timedOut: false });
    });
  });
}

/** navigator.platform을 바꾼다. 파일명 바이트 한도가 OS마다 달라 테스트에서 고른다. */
export function setPlatform(platform: 'Win32' | 'MacIntel' | 'Linux x86_64'): void {
  Object.defineProperty(globalThis.navigator, 'platform', { value: platform, configurable: true });
}
