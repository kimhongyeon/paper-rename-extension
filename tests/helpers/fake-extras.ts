// WXT 가짜 브라우저(@webext-core/fake-browser)에 없는 API를 보충한다.
// 구현돼 있는 것: storage(영역별 분리), runtime 메시지, tabs, windows, webNavigation(리스너만), action 일부.
// 없는 것: downloads, scripting, permissions. 이 파일이 downloads를 채운다.
// scripting·permissions는 2.10에서 필요해질 때 더한다(PLAN.md 6.6).
import { vi } from 'vitest';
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
