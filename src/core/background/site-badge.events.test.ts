import { beforeEach, expect, it, vi } from 'vitest';
import { startSiteControls } from './site-badge';
import { ACTION_STATE } from '../config/app';
const m = vi.hoisted(() => ({
  installed: vi.fn(),
  inject: vi.fn(),
  storage: vi.fn(),
  get: vi.fn(),
  query: vi.fn(),
  contains: vi.fn(),
  updated: vi.fn(),
  activated: vi.fn(),
  changed: vi.fn(),
  added: vi.fn(),
  removed: vi.fn(),
  text: vi.fn(),
  color: vi.fn(),
  title: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { onInstalled: { addListener: m.installed } },
    scripting: { executeScript: m.inject },
    storage: { sync: { get: m.storage }, onChanged: { addListener: m.changed } },
    tabs: {
      get: m.get,
      query: m.query,
      onUpdated: { addListener: m.updated },
      onActivated: { addListener: m.activated },
    },
    permissions: { contains: m.contains, onAdded: { addListener: m.added }, onRemoved: { addListener: m.removed } },
    action: { setBadgeText: m.text, setBadgeBackgroundColor: m.color, setTitle: m.title },
  },
}));
const kci = 'https://www.kci.go.kr/detail';
const origin = 'https://journal.example.org';
beforeEach(() => {
  vi.resetAllMocks();
  m.storage.mockResolvedValue({ allowedSites: [{ origin, kind: 'site' }], disabledBuiltinSites: ['kci'] });
  m.get.mockResolvedValue({ url: origin });
  m.query.mockResolvedValue([{ id: 3 }, {}]);
  m.contains.mockResolvedValue(true);
});
it('권한 추가·삭제 때 배지를 갱신하며 파일명 판정은 권한 조회를 기다리지 않는다', async () => {
  const first = Promise.withResolvers<boolean>();
  m.contains.mockReturnValueOnce(first.promise);
  const controls = startSiteControls();
  expect(await controls.skip({ referrer: kci })).toBe(true);
  expect(controls.disabled(kci)).toBe(true);
  expect(await controls.skip({ url: origin })).toBe(false);
  expect(m.text).not.toHaveBeenCalled();
  first.resolve(false);
  await vi.waitFor(() => expect(m.text).toHaveBeenCalledWith({ tabId: 3, text: '' }));
  m.added.mock.calls[0]![0]();
  await vi.waitFor(() => expect(m.text).toHaveBeenLastCalledWith({ tabId: 3, text: 'ON' }));
  expect(m.color).toHaveBeenLastCalledWith({ tabId: 3, color: ACTION_STATE.ON_BADGE_COLOR });
  m.contains.mockRejectedValueOnce(new Error());
  m.removed.mock.calls[0]![0]();
  await vi.waitFor(() => expect(m.text).toHaveBeenLastCalledWith({ tabId: 3, text: '' }));
  expect(m.color).toHaveBeenLastCalledWith({ tabId: 3, color: ACTION_STATE.OFF_BADGE_COLOR });
  expect(m.get).toHaveBeenCalledTimes(3);
});
it('늦은 탭 응답은 최신 배지를 덮지 않고 닫힌 탭은 무시한다', async () => {
  m.query.mockRejectedValueOnce(new Error());
  const old = Promise.withResolvers<{ url: string }>();
  m.get.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ url: kci }).mockRejectedValueOnce(new Error());
  startSiteControls();
  const update = m.updated.mock.calls[0]![0];
  update(3, {});
  update(3, { status: 'loading' });
  update(3, { url: kci });
  await vi.waitFor(() => expect(m.text).toHaveBeenCalledWith({ tabId: 3, text: 'OFF' }));
  old.resolve({ url: origin });
  m.activated.mock.calls[0]![0]({ tabId: 4 });
  await new Promise((r) => setTimeout(r, 0));
  expect(m.get).toHaveBeenCalledTimes(3);
  expect(m.text).toHaveBeenCalledOnce();
});
it('동기화 설정의 최신 변경만 반영하며 조회 실패 시 마지막 설정을 유지한다', async () => {
  const old = Promise.withResolvers<object>();
  m.storage.mockReturnValueOnce(old.promise);
  m.query.mockResolvedValue([]);
  const controls = startSiteControls();
  const changed = m.changed.mock.calls[0]![0];
  changed({ settings: {} }, 'local');
  changed({ other: {} }, 'sync');
  expect(m.storage).toHaveBeenCalledOnce();
  for (const key of ['allowedSites', 'settings', 'archReportSettings']) changed({ [key]: {} }, 'sync');
  expect(m.storage).toHaveBeenCalledTimes(4);
  expect(await controls.skip({ finalUrl: kci })).toBe(true);
  old.resolve({});
  await old.promise;
  expect(controls.disabled(kci)).toBe(true);
  m.storage.mockRejectedValueOnce(new Error());
  changed({ settings: {} }, 'sync');
  expect(await controls.skip({ url: kci })).toBe(true);
});

it('사이트 권한이 있을 때만 허용된 사이트로 판정하고 프록시는 제외한다', async () => {
  m.query.mockResolvedValue([]);
  m.storage.mockResolvedValue({
    allowedSites: [
      { origin, kind: 'site' },
      { origin: 'https://*.proxy.example.org', kind: 'proxy' },
    ],
  });
  const controls = startSiteControls();
  expect(await controls.allowed(origin + '/article')).toBe(true);
  expect(await controls.allowed('https://other.example.org/article')).toBe(false);
  expect(await controls.allowed('https://library.proxy.example.org/article')).toBe(false);
  m.contains.mockResolvedValue(false);
  m.removed.mock.calls[0]![0]();
  expect(await controls.allowed(origin + '/article')).toBe(false);
});
it('설치 및 업데이트 때에만 이미 열려 있는 활성 사이트와 허용한 사이트를 연결한다', async () => {
  startSiteControls();
  m.query.mockResolvedValue([
    { id: 10, url: kci },
    { id: 11, url: 'https://unknown.test/' },
    { id: 12, url: origin },
    { id: 13, url: 'https://heripo.app/basecamp' },
    { id: 14 },
    { url: origin },
  ]);
  m.inject.mockRejectedValueOnce(new Error('closed')).mockResolvedValue([]);
  const installed = m.installed.mock.calls[0]![0];
  installed({ reason: 'chrome_update' });
  expect(m.query).toHaveBeenCalledOnce();
  for (const reason of ['install', 'update']) {
    m.inject.mockClear();
    installed({ reason });
    await vi.waitFor(() => expect(m.inject).toHaveBeenCalledTimes(2));
    expect(m.inject.mock.calls.map(([entry]) => entry.target)).toEqual([
      { tabId: 12, allFrames: true },
      { tabId: 13, allFrames: true },
    ]);
  }
  m.query.mockRejectedValueOnce(new Error('closed'));
  installed({ reason: 'install' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(m.inject).toHaveBeenCalledTimes(2);
});
