import { afterEach, expect, it, vi } from 'vitest';
import { createAutoAccess, createDownloadOffer } from './auto-access';

function connection() {
  let respond = (value: unknown) => {
    void value;
  };
  let close = () => {};
  const port = {
    postMessage: vi.fn(),
    onMessage: {
      addListener(fn: typeof respond) {
        respond = fn;
      },
    },
    onDisconnect: {
      addListener(fn: typeof close) {
        close = fn;
      },
    },
  };
  return { port, reply: (value: unknown) => respond(value), close: () => close() };
}
afterEach(() => vi.useRealTimers());
it('현재 승인 건만 이어가고 동시에 들어온 다른 문서와 예전 응답은 무시한다', async () => {
  const open = vi.fn(async () => {});
  const access = createAutoAccess(open);
  const first = access.request('page');
  expect(await access.request('pdf')).toBe(false);
  const a = connection();
  access.connect(a.port);
  expect(a.port.postMessage).toHaveBeenCalledWith('page');
  a.close();
  expect(await first).toBe(false);
  const next = access.request('scan');
  const b = connection();
  access.connect(b.port);
  a.reply('continue');
  b.reply('cancel');
  expect(await next).toBe(false);
  const done = access.request('pdf');
  const c = connection();
  access.connect(c.port);
  c.reply('continue');
  expect(await done).toBe(true);
  expect(open).toHaveBeenCalledTimes(3);
});
it('열 수 없거나 응답이 없으면 승인하지 않는다', async () => {
  vi.useFakeTimers();
  const access = createAutoAccess(vi.fn(async () => {}).mockRejectedValueOnce(new Error('no window')));
  expect(await access.request('page')).toBe(false);
  const stale = access.request('pdf');
  await vi.advanceTimersByTimeAsync(120000);
  expect(await stale).toBe(false);
});

it('페이지와 스캔본이 한 번만 안내하고 표시 확인은 워커 재시작 뒤에도 유지한다', async () => {
  const data: Record<string, unknown> = {};
  const local = {
    get: async () => data,
    set: async (values: Record<string, unknown>) => {
      Object.assign(data, values);
    },
  };
  const show = vi.fn(async () => true);
  const offer = createDownloadOffer(local, show);
  const yes = async () => true;
  await offer(async () => false);
  expect(show).not.toHaveBeenCalled();
  await Promise.all([offer(yes, true), offer(yes)]);
  await createDownloadOffer(local, show)(yes);
  expect(show).toHaveBeenCalledExactlyOnceWith('download-scan');
  expect(Object.values(data)).toEqual([true]);
});

it('팝업이 열리지 않았거나 표시 전에 닫히면 다음 기회에 다시 알린다', async () => {
  const local = { get: async () => ({}), set: vi.fn(async () => {}) };
  const open = vi.fn(async () => {}).mockRejectedValueOnce(new Error('no window'));
  const access = createAutoAccess(open);
  const offer = createDownloadOffer(local, access.request);
  const eligible = async () => true;
  await offer(eligible);
  const second = offer(eligible);
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  const a = connection();
  access.connect(a.port);
  a.close();
  await second;
  expect(local.set).not.toHaveBeenCalled();
  const third = offer(eligible);
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(3));
  const b = connection();
  access.connect(b.port);
  expect(b.port.postMessage).toHaveBeenCalledWith('download');
  b.reply('shown');
  await third;
  expect(local.set).toHaveBeenCalledTimes(1);
});

it('대기 요청이 없거나 다른 팝업이 연결된 동안에는 새 연결에 작업을 보내지 않는다', async () => {
  const access = createAutoAccess(async () => {});
  const other = connection(),
    first = connection();
  access.connect(other.port);
  const task = access.request('page');
  access.connect(first.port);
  access.connect(other.port);
  expect(other.port.postMessage).not.toHaveBeenCalled();
  first.reply('continue');
  expect(await task).toBe(true);
});
