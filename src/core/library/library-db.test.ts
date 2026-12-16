// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { FOLDERS_STORE, idbRequest, JOURNAL_STORE, LIBRARY_DB_NAME, libraryDbOpener } from './library-db';

describe('폴더 정리 데이터베이스', () => {
  it('요청 실패를 호출자에게 전달한다', async () => {
    const error = new DOMException('읽기 실패', 'UnknownError');
    const request = { error } as IDBRequest;
    const result = idbRequest(request);
    request.onerror?.(new Event('error'));
    await expect(result).rejects.toBe(error);
  });

  it('열기 실패 후 다시 시도하고 성공한 연결은 공유한다', async () => {
    const error = new DOMException('열기 실패', 'UnknownError');
    const first = { error } as IDBOpenDBRequest;
    const database = {} as IDBDatabase;
    const second = { result: database } as IDBOpenDBRequest;
    const open = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const getDb = libraryDbOpener({ open } as unknown as IDBFactory);
    const failed = getDb();
    first.onerror?.(new Event('error'));
    await expect(failed).rejects.toBe(error);
    const retry = getDb();
    expect(getDb()).toBe(retry);
    second.onsuccess?.(new Event('success'));
    await expect(retry).resolves.toBe(database);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('이전 버전의 폴더 저장소를 보존하면서 작업 기록 저장소를 추가한다', async () => {
    const factory = new IDBFactory();
    const request = factory.open(LIBRARY_DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(FOLDERS_STORE);
    const old = await idbRequest(request);
    old.close();
    const db = await libraryDbOpener(factory)();
    expect([...db.objectStoreNames]).toEqual([FOLDERS_STORE, JOURNAL_STORE]);
    db.close();
  });
  it('작업 기록 저장소가 이미 있어도 폴더 저장소를 추가한다', async () => {
    const factory = new IDBFactory();
    const request = factory.open(LIBRARY_DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(JOURNAL_STORE, { autoIncrement: true });
    const old = await idbRequest(request);
    old.close();
    const db = await libraryDbOpener(factory)();
    expect([...db.objectStoreNames]).toEqual([FOLDERS_STORE, JOURNAL_STORE]);
    db.close();
  });
});
