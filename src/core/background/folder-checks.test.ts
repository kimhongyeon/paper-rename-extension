import { beforeEach, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { startFolderChecks } from './folder-checks';
import { ORGANIZER } from '../library/organizer-config';
import { INBOX_STARTUP_ACCESS_KEY, LIBRARY_STARTUP_ACCESS_KEY } from '../library/startup-access';

const m = vi.hoisted(() => ({ listen: vi.fn(), open: vi.fn(), root: vi.fn(), inbox: vi.fn() }));
vi.mock('wxt/browser', async (original) => {
  const { browser: b } = await original<typeof import('wxt/browser')>();
  return {
    browser: {
      storage: b.storage,
      tabs: { create: m.open },
      runtime: { getURL: b.runtime.getURL, onStartup: { addListener: m.listen } },
    },
  };
});
vi.mock('../library/folder-store', async (original) => ({
  ...(await original<typeof import('../library/folder-store')>()),
  createFolderStore: (_: unknown, key: string) => ({ load: key === 'inbox' ? m.inbox : m.root }),
}));
const folder = (pickedAt: number, access: string) => ({ pickedAt, handle: { queryPermission: async () => access } });
const cfg = { root: 1, inbox: 2, mode: 'existing', paper: true, report: true, external: false, notify: false };
async function boot() {
  startFolderChecks();
  m.listen.mock.calls.at(-1)![0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
}
beforeEach(async () => {
  vi.resetAllMocks();
  m.root.mockResolvedValue(folder(1, 'granted'));
  m.inbox.mockResolvedValue(folder(2, 'prompt'));
  await browser.storage.local.set({ [ORGANIZER]: cfg });
});
it('두 폴더 권한을 각각 기록하고 재시작 안내는 같은 조합에 한 번만 연다', async () => {
  await boot();
  const data = await browser.storage.local.get([LIBRARY_STARTUP_ACCESS_KEY, INBOX_STARTUP_ACCESS_KEY]);
  expect(data[LIBRARY_STARTUP_ACCESS_KEY]).toMatchObject({ pickedAt: 1, access: 'granted' });
  expect(data[INBOX_STARTUP_ACCESS_KEY]).toMatchObject({ pickedAt: 2, access: 'prompt' });
  expect(m.open).toHaveBeenCalledWith({ url: expect.stringContaining('options.html#folder-access') });
  await boot();
  expect(m.inbox).toHaveBeenCalledOnce();
  await browser.storage.session.clear();
  await boot();
  expect(m.open).toHaveBeenCalledOnce();
});
it('두 권한이 유지되거나 연결이 바뀌면 안내하지 않는다', async () => {
  m.inbox
    .mockResolvedValueOnce(folder(2, 'granted'))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(folder(3, 'prompt'));
  for (let i = 0; i < 3; i++) {
    await browser.storage.session.clear();
    await boot();
  }
  expect(m.open).not.toHaveBeenCalled();
});
it('권한 확인 또는 전용 탭 열기 실패 시 다음 시작에 다시 시도한다', async () => {
  vi.spyOn(browser.storage.session, 'get').mockRejectedValueOnce(new Error());
  await boot();
  vi.restoreAllMocks();
  m.root.mockResolvedValue(folder(1, 'prompt'));
  m.open.mockRejectedValueOnce(new Error());
  await browser.storage.session.clear();
  await boot();
  await browser.storage.session.clear();
  await boot();
  expect(m.open).toHaveBeenCalledTimes(2);
});
