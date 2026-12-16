import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { LIBRARY_STARTUP_ACCESS_KEY } from '../../core/library/startup-access';
import type { FolderHandle, FolderStore, StoredFolder } from '../../core/library/folder-store';
import { createBrowserLibraryApi } from './library-api';

function setup() {
  const handle: FolderHandle = {
    kind: 'directory',
    name: '논문',
    queryPermission: vi.fn(async () => 'prompt' as const),
    requestPermission: vi.fn(async () => 'granted' as const),
  };
  const folder: StoredFolder = { handle, name: handle.name, pickedAt: 42 };
  const store: FolderStore = {
    load: vi.fn(async () => folder),
    save: vi.fn(async () => folder),
    clear: vi.fn(async () => {}),
  };
  return { handle, folder, store };
}

describe('폴더 정리 브라우저 API', () => {
  it('선택 창을 즉시 열고 선택한 핸들을 저장한다', async () => {
    const { handle, folder, store } = setup();
    const picker = vi.fn(async () => handle);
    const api = createBrowserLibraryApi(store, picker);
    const pending = api.pick();
    expect(picker).toHaveBeenCalledWith({ mode: 'readwrite', id: 'paper-rename-library', startIn: 'downloads' });
    expect(await pending).toEqual({ ok: true, folder });
    expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(handle.requestPermission).toHaveBeenCalledBefore(vi.mocked(store.save));
    expect(store.save).toHaveBeenCalledWith(handle);
    expect(await api.access(handle)).toBe('prompt');
    expect(await api.request(handle)).toBe('granted');
    await api.clear();
    expect(store.clear).toHaveBeenCalledOnce();
  });

  it('선택 취소와 선택 창·저장 실패를 구분한다', async () => {
    const { store, handle } = setup();
    const aborted = Object.assign(new Error('cancel'), { name: 'AbortError' });
    expect(
      await createBrowserLibraryApi(store, async () => {
        throw aborted;
      }).pick(),
    ).toEqual({ ok: false, reason: 'aborted' });
    expect(
      await createBrowserLibraryApi(store, async () => {
        throw new Error('failure');
      }).pick(),
    ).toEqual({ ok: false, reason: 'error' });
    vi.mocked(store.save).mockRejectedValue(new Error('storage'));
    expect(await createBrowserLibraryApi(store, async () => handle).pick()).toEqual({ ok: false, reason: 'error' });
    expect(await createBrowserLibraryApi(store, undefined).pick()).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('선택 창이 동기적으로 실패해도 오류를 반환하고 저장하지 않으며 다음 시도를 허용한다', async () => {
    const { store, handle } = setup();
    const picker = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new DOMException('picker unavailable', 'SecurityError');
      })
      .mockResolvedValue(handle);
    const api = createBrowserLibraryApi(store, picker);
    expect(await api.pick()).toEqual({ ok: false, reason: 'error' });
    expect(store.save).not.toHaveBeenCalled();
    expect(await api.pick()).toMatchObject({ ok: true });
    expect(store.save).toHaveBeenCalledOnce();
  });

  it('선택 창이 동기적으로 취소되면 오류가 아닌 취소로 처리한다', async () => {
    const { store } = setup();
    const api = createBrowserLibraryApi(store, () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    expect(await api.pick()).toEqual({ ok: false, reason: 'aborted' });
    expect(store.save).not.toHaveBeenCalled();
  });

  it('저장된 폴더를 읽지 못하면 오류를 알린다', async () => {
    const { store } = setup();
    vi.mocked(store.load).mockRejectedValue(new Error('database'));
    await expect(createBrowserLibraryApi(store).load()).rejects.toThrow('database');
  });

  it('시작 권한 저장소를 읽지 못하면 기록 없음으로 처리한다', async () => {
    const { store } = setup();
    const get = vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValueOnce(new Error('storage'));
    expect(await createBrowserLibraryApi(store).startup()).toBeNull();
    get.mockRestore();
  });

  it('시작 권한 기록의 변경만 구독하고 해제한다', async () => {
    const { store } = setup();
    const api = createBrowserLibraryApi(store);
    const changed = vi.fn();
    const stop = api.watchStartup!(changed);
    const value = { pickedAt: 42, access: 'granted', at: 100 };
    await fakeBrowser.storage.local.set({ [LIBRARY_STARTUP_ACCESS_KEY]: value });
    expect(changed).toHaveBeenCalledOnce();
    expect(await api.startup()).toEqual(value);
    await fakeBrowser.storage.local.set({ other: true });
    expect(changed).toHaveBeenCalledOnce();
    await fakeBrowser.storage.local.set({ organizerInboxStartupAccess: value });
    await fakeBrowser.storage.session.set({ resumeOrganizer: 123 });
    expect(changed).toHaveBeenCalledTimes(3);
    stop();
    await fakeBrowser.storage.local.set({ [LIBRARY_STARTUP_ACCESS_KEY]: null });
    expect(changed).toHaveBeenCalledTimes(3);
    expect(await api.startup()).toBeNull();
  });
});
it('검증할 핸들은 선택만 하고 저장하지 않는다', async () => {
  const { store, handle } = setup();
  expect(await createBrowserLibraryApi(store, async () => handle).pick(false)).toMatchObject({
    ok: true,
    folder: { handle, name: handle.name },
  });
  expect(store.save).not.toHaveBeenCalled();
});
