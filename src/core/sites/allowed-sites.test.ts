import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALLOWED_SITES_KEY,
  loadAllowedSites,
  startAllowedSites,
  waitForAllowedSites,
  type StorageApi,
} from './allowed-sites';
import { getAllowedSites } from './site-policy';

const ENTRY = { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' } as const;

describe('loadAllowedSites', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('콜백식 저장소에서 읽는다', async () => {
    const api: StorageApi = { storage: { sync: { get: (_k, cb) => cb?.({ [ALLOWED_SITES_KEY]: [ENTRY] }) } } };
    await loadAllowedSites(api);
    expect(getAllowedSites()).toEqual([ENTRY]);
  });

  it('Promise식 저장소에서 읽는다', async () => {
    const api: StorageApi = { storage: { sync: { get: async () => ({ [ALLOWED_SITES_KEY]: [ENTRY] }) } } };
    await loadAllowedSites(api);
    expect(getAllowedSites()).toEqual([ENTRY]);
  });

  it('올바르지 않은 항목은 버린다', async () => {
    const api: StorageApi = {
      storage: { sync: { get: async () => ({ [ALLOWED_SITES_KEY]: [ENTRY, { origin: 'x', kind: 'proxy' }] }) } },
    };
    await loadAllowedSites(api);
    expect(getAllowedSites()).toEqual([ENTRY]);
  });

  it('저장소가 없거나 실패하면 빈 목록', async () => {
    await loadAllowedSites({});
    expect(getAllowedSites()).toEqual([]);
    await loadAllowedSites({
      storage: {
        sync: {
          get: () => {
            throw new Error('boom');
          },
        },
      },
    });
    expect(getAllowedSites()).toEqual([]);
    await loadAllowedSites({ storage: { sync: { get: () => Promise.reject(new Error('boom')) } } });
    expect(getAllowedSites()).toEqual([]);
  });
});

describe('startAllowedSites', () => {
  it('저장소 변경을 바로 반영한다(sync 영역의 해당 키만)', async () => {
    let listener: ((changes: Record<string, { newValue?: unknown }>, area: string) => void) | undefined;
    const api: StorageApi = {
      storage: {
        sync: { get: async () => ({}) },
        onChanged: { addListener: (fn) => void (listener = fn) },
      },
    };
    await startAllowedSites(api);
    expect(getAllowedSites()).toEqual([]);
    listener!({ [ALLOWED_SITES_KEY]: { newValue: [ENTRY] } }, 'local');
    expect(getAllowedSites()).toEqual([]);
    listener!({ other: { newValue: 1 } }, 'sync');
    expect(getAllowedSites()).toEqual([]);
    listener!({ [ALLOWED_SITES_KEY]: { newValue: [ENTRY] } }, 'sync');
    expect(getAllowedSites()).toEqual([ENTRY]);
  });
});

describe('waitForAllowedSites', () => {
  it('읽기가 늦으면 상한 시간에 풀린다', async () => {
    vi.useFakeTimers();
    let resolved = false;
    void waitForAllowedSites(new Promise(() => {}), 300).then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(299);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe(true);
    vi.useRealTimers();
  });
});

it('콜백과 Promise 모두 응답해도 먼저 받은 허용 목록을 유지한다', async () => {
  await loadAllowedSites({
    storage: {
      sync: {
        get(_, done) {
          done?.({ [ALLOWED_SITES_KEY]: [ENTRY] });
          return Promise.resolve({});
        },
      },
    },
  });
  expect(getAllowedSites()).toEqual([ENTRY]);
});
