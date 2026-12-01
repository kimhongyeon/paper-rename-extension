// 2.18: legacy에서 옮긴 런타임 코드가 쓰는 chrome.* 콜백 API의 타입.
// 이 모듈들은 6.9의 방침대로 콜백 형태를 유지하며, 실행 시에는 전역 chrome(크롬에서 WXT의 browser와 같다,
// 테스트에서는 가짜 객체)을 부르는 순간에 읽는다. 쓰는 쪽은 `declare const chrome: ChromeApi;`로 타입만 붙인다
// (출력 코드가 바뀌지 않는다). 실제 크롬의 형태 중 우리가 쓰는 부분만 적었다.

export type StorageItems = Record<string, unknown>;

export interface ChromeEvent<T extends (...args: never[]) => unknown> {
  addListener(callback: T): void;
  removeListener?(callback: T): void;
  hasListener?(callback: T): boolean;
}

export interface ChromeStorageArea {
  get(keys: string | string[] | null, callback: (items: StorageItems) => void): void;
  set(items: StorageItems, callback?: () => void): void;
  remove(keys: string | string[], callback?: () => void): void;
}

export interface ChromeTab {
  id?: number;
  windowId?: number;
  url?: string;
  active?: boolean;
  openerTabId?: number;
}

export interface ChromeTabChangeInfo {
  status?: string;
  url?: string;
}

export interface ChromeMessageSender {
  id?: string;
  url?: string;
  frameId?: number;
  tab?: ChromeTab;
}

export interface ChromeDownloadItem {
  id: number;
  url?: string;
  finalUrl?: string;
  referrer?: string;
  filename?: string;
  mime?: string;
  byExtensionId?: string;
  byExtensionName?: string;
  state?: string;
  [key: string]: unknown;
}

export interface ChromeDownloadDelta {
  id: number;
  filename?: unknown;
  mime?: unknown;
  url?: unknown;
  state?: unknown;
}

export interface ChromeApi {
  runtime: {
    id: string;
    lastError?: { message?: string };
    sendMessage(message: unknown, callback?: (response: unknown) => void): void;
    onMessage: ChromeEvent<
      (message: unknown, sender: ChromeMessageSender, sendResponse: (response?: unknown) => void) => unknown
    >;
    onInstalled: ChromeEvent<(details?: unknown) => void>;
    onStartup: ChromeEvent<() => void>;
  };
  storage: {
    sync: ChromeStorageArea;
    local: ChromeStorageArea;
    session?: ChromeStorageArea;
    onChanged: ChromeEvent<
      (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void
    >;
  };
  action: {
    setBadgeText(details: { text: string }): unknown;
    setBadgeBackgroundColor(details: { color: string }): unknown;
    setTitle(details: { title: string }): unknown;
  };
  tabs: {
    query(queryInfo: Record<string, unknown>, callback: (tabs: ChromeTab[]) => void): void;
    sendMessage(
      tabId: number,
      message: unknown,
      options: { frameId?: number },
      callback: (response: unknown) => void,
    ): void;
    onCreated: ChromeEvent<(tab: ChromeTab) => void>;
    onUpdated: ChromeEvent<(tabId: number, changeInfo: ChromeTabChangeInfo, tab: ChromeTab) => void>;
    onRemoved: ChromeEvent<(tabId: number) => void>;
  };
  windows: {
    getLastFocused(options: Record<string, unknown>, callback: (window?: { id?: number }) => void): void;
  };
  downloads: {
    search(query: Record<string, unknown>, callback: (items: ChromeDownloadItem[]) => void): void;
    onCreated: ChromeEvent<(item: ChromeDownloadItem) => void>;
    onChanged: ChromeEvent<(delta: ChromeDownloadDelta) => void>;
  };
}
