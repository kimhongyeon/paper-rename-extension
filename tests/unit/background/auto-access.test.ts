import { afterEach, expect, it, vi } from 'vitest';
import { createAutoAccess } from '../../../src/core/background/auto-access';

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
