// @vitest-environment node
// 6.2(PLAN.md 12.1 결과): 폴더 핸들 저장(IndexedDB), 권한 묻기·요청, 브라우저 시작 때의 권한 기록, 화면 상태.
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { folderStatus } from '../../../src/core/library/folder-status';
import {
  createFolderStore,
  folderAccess,
  requestFolderAccess,
  type FolderHandle,
  type StoredFolder,
} from '../../../src/core/library/folder-store';
import {
  LIBRARY_STARTUP_ACCESS_KEY,
  parseStartupAccess,
  recordStartupAccess,
  recordStartupAccessOnce,
  type StartupAccess,
} from '../../../src/core/library/startup-access';

// 실제 핸들은 structured clone을 거쳐도 메서드가 남지만, 가짜는 함수가 복제되지 않아 이름·종류만 넣는다.
const cloneable = (name: string) => ({ kind: 'directory', name }) as unknown as FolderHandle;

function handle(state: PermissionState | Error, requested: PermissionState | Error = 'granted'): FolderHandle {
  return {
    kind: 'directory',
    name: '논문',
    queryPermission: vi.fn(async () => {
      if (state instanceof Error) throw state;
      return state;
    }),
    requestPermission: vi.fn(async () => {
      if (requested instanceof Error) throw requested;
      return requested;
    }),
  };
}

describe('폴더 핸들 저장소', () => {
  it('저장 → 읽기 → 끊기, 다시 열어도(같은 DB) 남는다', async () => {
    const factory = new IDBFactory();
    const store = createFolderStore(factory);
    expect(await store.load()).toBeNull();
    const saved = await store.save(cloneable('논문'), 1000);
    expect(saved).toMatchObject({ name: '논문', pickedAt: 1000 });
    expect(await createFolderStore(factory).load()).toMatchObject({
      name: '논문',
      pickedAt: 1000,
      handle: { kind: 'directory' },
    });
    await store.save(cloneable('보고서'), 2000);
    expect((await store.load())?.name).toBe('보고서');
    await store.clear();
    expect(await createFolderStore(factory).load()).toBeNull();
  });

  it('모양이 틀린 값은 없는 것으로 본다', async () => {
    const factory = new IDBFactory();
    await createFolderStore(factory).save(cloneable('x'), 1);
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = factory.open('paper-rename-library', 1);
      req.onsuccess = () => resolve(req.result);
    });
    for (const bad of [{ name: 'x', pickedAt: 1, handle: { kind: 'file', name: 'x' } }, { name: 1 }, 'text', null]) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction('folders', 'readwrite');
        tx.objectStore('folders').put(bad, 'root');
        tx.oncomplete = () => resolve();
      });
      expect(await createFolderStore(factory).load()).toBeNull();
    }
  });

  it('권한 묻기·요청은 이유 대신 상태를 돌려주고, 던지면 error', async () => {
    expect(await folderAccess(handle('granted'))).toBe('granted');
    expect(await folderAccess(handle('prompt'))).toBe('prompt');
    expect(await folderAccess(handle(new DOMException('gone', 'NotFoundError')))).toBe('error');
    const h = handle('prompt', 'granted');
    expect(await requestFolderAccess(h)).toBe('granted');
    expect(h.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(await requestFolderAccess(handle('prompt', new DOMException('no gesture', 'SecurityError')))).toBe('error');
  });
});

describe('브라우저 시작 때 권한 기록', () => {
  const area = () => {
    const data: Record<string, unknown> = {};
    return {
      data,
      set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)),
      remove: vi.fn(async (key: string) => void delete data[key]),
    };
  };
  const folder = (h: FolderHandle, pickedAt = 1000): StoredFolder => ({ handle: h, name: h.name, pickedAt });

  it('폴더가 있으면 그 선택(pickedAt)과 권한을 적고, 없거나 읽지 못하면 기록을 지운다', async () => {
    const local = area();
    expect(await recordStartupAccess({ load: async () => folder(handle('granted')) }, local, 5000)).toEqual({
      pickedAt: 1000,
      access: 'granted',
      at: 5000,
    });
    expect(local.data[LIBRARY_STARTUP_ACCESS_KEY]).toEqual({ pickedAt: 1000, access: 'granted', at: 5000 });
    await recordStartupAccess({ load: async () => folder(handle('prompt')) }, local, 6000);
    expect(local.data[LIBRARY_STARTUP_ACCESS_KEY]).toMatchObject({ access: 'prompt' });
    await recordStartupAccess({ load: async () => null }, local);
    expect(local.data).not.toHaveProperty(LIBRARY_STARTUP_ACCESS_KEY);
    local.data[LIBRARY_STARTUP_ACCESS_KEY] = { pickedAt: 1, access: 'granted', at: 1 };
    await recordStartupAccess({ load: () => Promise.reject(new Error('idb')) }, local);
    expect(local.data).not.toHaveProperty(LIBRARY_STARTUP_ACCESS_KEY);
  });

  it('세션마다 워커가 처음 뜰 때 한 번만 기록한다(깨어날 때마다 다시 보지 않는다)', async () => {
    const local = area();
    const sessionData: Record<string, unknown> = {};
    const session = {
      get: async (key: string) => ({ [key]: sessionData[key] }),
      set: async (items: Record<string, unknown>) => void Object.assign(sessionData, items),
    };
    const load = vi.fn(async () => folder(handle('granted')));
    expect(await recordStartupAccessOnce({ load }, local, session, 7)).toMatchObject({ access: 'granted', at: 7 });
    expect(await recordStartupAccessOnce({ load: async () => folder(handle('prompt')) }, local, session, 8)).toBe(
      'skipped',
    );
    expect(local.data[LIBRARY_STARTUP_ACCESS_KEY]).toMatchObject({ access: 'granted', at: 7 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('기록 읽기는 모양이 맞을 때만', () => {
    expect(parseStartupAccess({ pickedAt: 1, access: 'granted', at: 2 })).toEqual({
      pickedAt: 1,
      access: 'granted',
      at: 2,
    });
    for (const bad of [null, {}, { pickedAt: 1, access: 'yes', at: 2 }, { pickedAt: '1', access: 'granted', at: 2 }])
      expect(parseStartupAccess(bad)).toBeNull();
  });
});

describe('화면 상태', () => {
  const f: StoredFolder = { handle: cloneable('논문'), name: '논문', pickedAt: 1000 };
  const startup = (access: StartupAccess['access'], pickedAt = 1000): StartupAccess => ({ pickedAt, access, at: 9 });
  it.each([
    [null, null, null, 'none'],
    [f, 'granted', startup('granted'), 'persistent'],
    [f, 'granted', startup('granted', 999), 'session'], // 다른 선택에 대한 기록
    [f, 'granted', startup('prompt'), 'session'], // 시작 때는 풀려 있었다(이번에 다시 허용)
    [f, 'granted', null, 'session'],
    [f, 'prompt', startup('granted'), 'needs-permission'], // 크롬 설정에서 지웠다 등
    [f, 'prompt', null, 'needs-permission'],
    [f, 'denied', null, 'unusable'],
    [f, 'error', startup('granted'), 'unusable'],
  ] as const)('%#: %s %s → %s', (folder, access, record, expected) => {
    expect(folderStatus(folder, access, record)).toBe(expected);
  });
});
