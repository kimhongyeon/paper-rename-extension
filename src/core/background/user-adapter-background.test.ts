import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { handleUserAdapterMessage, USER_ADAPTERS_STORAGE_KEY } from './user-adapter-background';

afterEach(() => vi.unstubAllGlobals());

it('유효하지 않거나 허용되지 않은 주소의 학습 규칙은 저장하지 않는다', () => {
  const set = vi.fn();
  vi.stubGlobal('chrome', { runtime: {}, storage: { local: { get: vi.fn(), set } } });
  const reply = vi.fn();
  expect(handleUserAdapterMessage({ type: PAPER_MESSAGES.GET_USER_ADAPTER, pageUrl: 'file:///tmp/a' }, reply)).toBe(
    false,
  );
  expect(reply).toHaveBeenLastCalledWith({ success: true, host: '', adapter: null });
  expect(
    handleUserAdapterMessage({ type: PAPER_MESSAGES.SET_USER_ADAPTER, host: 'bad host', adapter: null }, reply),
  ).toBe(false);
  expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['host'] });
  expect(
    handleUserAdapterMessage(
      { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://example.org', adapter: null },
      reply,
    ),
  ).toBe(false);
  expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['not-allowed-site'] });
  expect(set).not.toHaveBeenCalled();
});

it('저장소가 없으면 목록 조회와 새 규칙 저장 모두 실패한다', () => {
  vi.stubGlobal('chrome', {});
  const reply = vi.fn();
  expect(handleUserAdapterMessage({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS }, reply)).toBe(true);
  expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['storage'] });
  expect(
    handleUserAdapterMessage(
      { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.kci.go.kr/a', adapter: null },
      reply,
    ),
  ).toBe(true);
  expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['storage'] });
});

it('기존 규칙 조회가 실패하면 빈 목록으로 처리하거나 기존 규칙을 덮어쓰지 않는다', () => {
  const runtime: { lastError?: unknown } = {};
  const set = vi.fn();
  const get = vi.fn((_key: string, callback: (items: unknown) => void) => {
    runtime.lastError = new Error('storage unavailable');
    callback(undefined);
    runtime.lastError = undefined;
  });
  vi.stubGlobal('chrome', { runtime, storage: { local: { get, set } } });
  const reply = vi.fn();
  for (const message of [
    { type: PAPER_MESSAGES.GET_USER_ADAPTER, pageUrl: 'https://www.kci.go.kr/a' },
    { type: PAPER_MESSAGES.LIST_USER_ADAPTERS },
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.kci.go.kr/a', adapter: null },
  ]) {
    handleUserAdapterMessage(message, reply);
    expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['storage'] });
  }
  expect(set).not.toHaveBeenCalled();
  get.mockImplementationOnce(() => {
    throw new Error('storage unavailable');
  });
  handleUserAdapterMessage({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS }, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['storage'] });
});

it('저장된 규칙 목록은 최근 순으로 반환하고 저장소 오류를 성공으로 표시하지 않는다', () => {
  const rules = {
    'www.kci.go.kr': { host: 'www.kci.go.kr', at: 1, fields: { title: [{ selector: 'h1' }] } },
    'www.riss.kr': { host: 'www.riss.kr', at: 2, labels: { 저자: 'author' } },
  };
  const runtime: { lastError?: unknown } = {};
  const get = vi.fn((_key: string, callback: (value: unknown) => void) =>
    callback({ [USER_ADAPTERS_STORAGE_KEY]: rules }),
  );
  const set = vi.fn((_items: unknown, callback: () => void) => {
    runtime.lastError = new Error('storage');
    callback();
    runtime.lastError = undefined;
  });
  vi.stubGlobal('chrome', { runtime, storage: { local: { get, set } } });
  const reply = vi.fn();
  handleUserAdapterMessage({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS }, reply);
  expect(reply).toHaveBeenLastCalledWith({
    success: true,
    adapters: [
      expect.objectContaining({ host: 'www.riss.kr', at: 2 }),
      expect.objectContaining({ host: 'www.kci.go.kr', at: 1 }),
    ],
  });
  handleUserAdapterMessage({ type: PAPER_MESSAGES.SET_USER_ADAPTER, host: 'www.kci.go.kr', adapter: null }, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: false, host: 'www.kci.go.kr' });
});

it('새 규칙을 검증해 등록 사이트에 저장하고 없는 호스트의 수정을 거부한다', () => {
  const values: Record<string, unknown> = {};
  const get = vi.fn((key: string, callback: (items: Record<string, unknown>) => void) =>
    callback({ [key]: values[key] }),
  );
  const set = vi.fn((items: Record<string, unknown>, callback: () => void) => {
    Object.assign(values, items);
    callback();
  });
  vi.stubGlobal('chrome', { runtime: {}, storage: { local: { get, set } } });
  const reply = vi.fn();
  const url = 'https://www.kci.go.kr/article';
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: url, adapter: { fields: { title: [{ selector: 'h1' }] } } },
    reply,
  );
  expect(reply).toHaveBeenLastCalledWith({ success: true, host: 'www.kci.go.kr' });
  handleUserAdapterMessage({ type: PAPER_MESSAGES.GET_USER_ADAPTER, pageUrl: url }, reply);
  expect(reply).toHaveBeenLastCalledWith({
    success: true,
    host: 'www.kci.go.kr',
    adapter: { fields: { title: [{ selector: 'h1' }] } },
  });
  handleUserAdapterMessage({ type: PAPER_MESSAGES.SET_USER_ADAPTER, host: 'www.riss.kr', adapter: null }, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: false, errors: ['unknown-host'] });
  handleUserAdapterMessage(
    {
      type: PAPER_MESSAGES.SET_USER_ADAPTER,
      host: 'www.kci.go.kr',
      adapter: { fields: { title: [{ selector: 'h1', attr: 'onclick' }] } },
    },
    reply,
  );
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ success: false }));
  expect(set).toHaveBeenCalledOnce();
});

it('동시에 서로 다른 사이트의 규칙을 저장해도 두 규칙이 모두 남는다', async () => {
  const values: Record<string, unknown> = {};
  const writes: Array<() => void> = [];
  const get = vi.fn((key: string, callback: (items: Record<string, unknown>) => void) =>
    callback({ [key]: structuredClone(values[key]) }),
  );
  const set = vi.fn((items: Record<string, unknown>, callback: () => void) => {
    writes.push(() => {
      Object.assign(values, items);
      callback();
    });
  });
  vi.stubGlobal('chrome', { runtime: {}, storage: { local: { get, set } } });
  const first = vi.fn();
  const second = vi.fn();
  const adapter = { fields: { title: [{ selector: 'h1' }] } };
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.kci.go.kr/a', adapter },
    first,
  );
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.riss.kr/a', adapter },
    second,
  );
  expect(get).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  writes.shift()!();
  await Promise.resolve();
  expect(first).toHaveBeenCalledWith({ success: true, host: 'www.kci.go.kr' });
  expect(get).toHaveBeenCalledTimes(2);
  writes.shift()!();
  expect(second).toHaveBeenCalledWith({ success: true, host: 'www.riss.kr' });
  expect(Object.keys(values[USER_ADAPTERS_STORAGE_KEY] as object).sort()).toEqual(['www.kci.go.kr', 'www.riss.kr']);
});

it('저장소 쓰기가 즉시 실패해도 다음 규칙 저장은 진행한다', async () => {
  const values: Record<string, unknown> = {};
  const get = vi.fn((key: string, callback: (items: Record<string, unknown>) => void) =>
    callback({ [key]: values[key] }),
  );
  const set = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('storage unavailable');
    })
    .mockImplementation((items: Record<string, unknown>, callback: () => void) => {
      Object.assign(values, items);
      callback();
    });
  vi.stubGlobal('chrome', { runtime: {}, storage: { local: { get, set } } });
  const first = vi.fn();
  const second = vi.fn();
  const adapter = { fields: { title: [{ selector: 'h1' }] } };
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.kci.go.kr/a', adapter },
    first,
  );
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.riss.kr/a', adapter },
    second,
  );
  await Promise.resolve();
  expect(first).toHaveBeenCalledWith({ success: false, host: 'www.kci.go.kr' });
  expect(second).toHaveBeenCalledWith({ success: true, host: 'www.riss.kr' });
  expect(Object.keys(values[USER_ADAPTERS_STORAGE_KEY] as object)).toEqual(['www.riss.kr']);
});

it('읽은 뒤 저장소가 사라지면 성공을 알리지 않고 다음 저장을 진행한다', async () => {
  let finishRead!: (items: Record<string, unknown>) => void;
  const get = vi.fn((_key: string, callback: (items: Record<string, unknown>) => void) => {
    finishRead = callback;
  });
  const set = vi.fn();
  const chrome = { runtime: {}, storage: { local: { get, set } as { get: typeof get; set: typeof set } | undefined } };
  vi.stubGlobal('chrome', chrome);
  const first = vi.fn();
  const adapter = { fields: { title: [{ selector: 'h1' }] } };
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.kci.go.kr/a', adapter },
    first,
  );
  chrome.storage.local = undefined;
  finishRead({});
  expect(first).toHaveBeenCalledWith({ success: false, host: 'www.kci.go.kr' });
  expect(set).not.toHaveBeenCalled();
  const second = vi.fn();
  handleUserAdapterMessage(
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 'https://www.riss.kr/a', adapter },
    second,
  );
  expect(second).toHaveBeenCalledWith({ success: false, errors: ['storage'] });
  await Promise.resolve();
});
