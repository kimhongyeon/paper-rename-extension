import { afterEach, describe, expect, it, vi } from 'vitest';
import { LLM_MESSAGES } from '../messaging/messages';
import { createVaultBackground, promiseArea, restrictLocalStorage } from './vault-background';

afterEach(() => vi.unstubAllGlobals());

describe('키 보관소 저장소 연결', () => {
  it('콜백형 저장소의 읽기, 쓰기, 삭제를 기다린다', async () => {
    const values: Record<string, unknown> = { key: 'value' };
    const raw = {
      get: (key: string, callback?: (items: Record<string, unknown>) => void) => callback?.({ [key]: values[key] }),
      set: (items: Record<string, unknown>, callback?: () => void) => {
        Object.assign(values, items);
        callback?.();
      },
      remove: (key: string, callback?: () => void) => {
        delete values[key];
        callback?.();
      },
    };
    const area = promiseArea(raw);
    expect(await area.get('key')).toEqual({ key: 'value' });
    await area.set({ next: 1 });
    await area.remove('key');
    expect(values).toEqual({ next: 1 });
  });

  it('Promise형 저장소의 결과와 예외를 전달한다', async () => {
    const failure = new Error('storage unavailable');
    const area = promiseArea({
      get: async () => ({ key: 'value' }),
      set: async () => {
        throw failure;
      },
      remove: () => {
        throw failure;
      },
    });
    expect(await area.get('key')).toEqual({ key: 'value' });
    await expect(area.set({ key: 1 })).rejects.toBe(failure);
    await expect(area.remove('key')).rejects.toBe(failure);
  });

  it('콜백형 저장소가 lastError를 보고하면 읽기·쓰기·삭제를 성공으로 취급하지 않는다', async () => {
    const runtime: { lastError?: { message: string } } = {};
    vi.stubGlobal('chrome', { runtime });
    const fail = (callback?: (...args: never[]) => void) => {
      runtime.lastError = { message: 'private storage error' };
      callback?.();
      runtime.lastError = undefined;
    };
    const area = promiseArea({
      get: (_key, callback) => fail(callback as (() => void) | undefined),
      set: (_items, callback) => fail(callback),
      remove: (_key, callback) => fail(callback),
    });
    await expect(area.get('key')).rejects.toThrow();
    await expect(area.set({ key: 1 })).rejects.toThrow();
    await expect(area.remove('key')).rejects.toThrow();
  });

  it('AI 설정 저장이 실패하면 상세 오류를 숨기고 실패 응답을 반환한다', async () => {
    const runtime: { lastError?: { message: string } } = {};
    vi.stubGlobal('chrome', { runtime });
    const local = {
      get: (_key: string, callback?: (items: Record<string, unknown>) => void) => callback?.({}),
      set: (_items: Record<string, unknown>, callback?: () => void) => {
        runtime.lastError = { message: 'private storage error' };
        callback?.();
        runtime.lastError = undefined;
      },
      remove: (_key: string, callback?: () => void) => callback?.(),
      setAccessLevel: async () => undefined,
    };
    const background = createVaultBackground({ storage: { local, session: local } }, { iterations: 1000 });
    const response = await new Promise((resolve) => {
      background.onMessage({ type: LLM_MESSAGES.SAVE_CONFIG, preferExternal: true }, resolve);
    });
    expect(response).toEqual({ ok: false, reason: 'error' });
  });

  it('콜백과 Promise가 함께 완료돼도 먼저 받은 결과만 사용한다', async () => {
    const area = promiseArea({
      get: (_key, callback) => {
        callback?.({ key: 'first' });
        callback?.({ key: 'second' });
        return Promise.resolve({ key: 'third' });
      },
      set: (_items, callback) => {
        callback?.();
        return Promise.resolve();
      },
      remove: (_key, callback) => callback?.(),
    });
    expect(await area.get('key')).toEqual({ key: 'first' });
    await expect(area.set({ key: 'value' })).resolves.toBeUndefined();
  });

  it('저장소가 빈 응답을 반환해도 빈 객체로 처리한다', async () => {
    const callbackArea = promiseArea({
      get: (_key, callback) => callback?.(undefined as unknown as Record<string, unknown>),
      set: (_items, callback) => callback?.(),
      remove: (_key, callback) => callback?.(),
    });
    const promiseAreaWithEmptyResult = promiseArea({
      get: () => Promise.resolve(undefined as unknown as Record<string, unknown>),
      set: async () => undefined,
      remove: async () => undefined,
    });
    expect(await callbackArea.get('missing')).toEqual({});
    expect(await promiseAreaWithEmptyResult.get('missing')).toEqual({});
  });

  it('저장소 접근 제한을 사용할 수 없거나 실패하면 안전하게 실패한다', async () => {
    const area = { get: vi.fn(), set: vi.fn(), remove: vi.fn() };
    expect(await restrictLocalStorage(area)).toBe(false);
    expect(
      await restrictLocalStorage({
        ...area,
        setAccessLevel: async () => {
          throw new Error('denied');
        },
      }),
    ).toBe(false);
    const setAccessLevel = vi.fn().mockResolvedValue(undefined);
    expect(await restrictLocalStorage({ ...area, setAccessLevel })).toBe(true);
    expect(setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });
});
