// @vitest-environment node
import { reportLocations } from './report-location';
import { it, expect, vi, beforeEach } from 'vitest';
import { browser } from 'wxt/browser';
import { createFakeFs } from '../../../tests/helpers/fake-fs';
import { DEFAULT_SETTINGS } from '../config/settings';
import type { RuntimeConfig } from '../config/runtime-settings';
import { ORGANIZED, ORGANIZER, RESUME_ORGANIZER, receipts, type OrganizerSettings } from '../library/organizer-config';
import { createDownloadOrganizer } from './download-organizer';

const m = vi.hoisted(() => ({ search: vi.fn(), open: vi.fn(), notify: vi.fn(), watch: vi.fn() }));
vi.mock('wxt/browser', async (original) => {
  const { browser: b } = await original<typeof import('wxt/browser')>();
  return {
    browser: {
      ...b,
      storage: { ...b.storage, onChanged: { addListener: m.watch } },
      downloads: { search: m.search },
      action: { openPopup: m.open },
      notifications: { create: m.notify },
    },
  };
});
const cfg: OrganizerSettings = {
  root: 10,
  inbox: 20,
  paper: true,
  report: true,
  mode: 'create',
  external: false,
  notify: true,
};
const item = { url: 'https://www.kci.go.kr/a.pdf', id: 13, filename: 'source.pdf' };
const suggestion = { filename: 'papers/백제.pdf', conflictAction: 'uniquify' as const };
const done = { id: 13, state: { current: 'complete' } };
const data = '%PDF-1.4';
const log = async () => receipts((await browser.storage.local.get(ORGANIZED))[ORGANIZED]);
beforeEach(() => {
  vi.clearAllMocks();
  m.open.mockResolvedValue(undefined);
});
async function setup(options: Partial<OrganizerSettings> = {}) {
  const box = createFakeFs(),
    root = createFakeFs();
  const config = { settings: structuredClone(DEFAULT_SETTINGS) } as RuntimeConfig;
  const generateObject = vi
    .fn()
    .mockResolvedValue({ ok: true, provider: 'builtin', value: { parent: '0', add: ['논문', '고고학'] } });
  const identify = vi.fn().mockResolvedValue('확인.pdf');
  const deps = {
    library: vi.fn(async () => ({ pickedAt: 10, name: '참고자료', handle: root.root })),
    inbox: vi.fn(async () => ({ pickedAt: 20, name: '임시', handle: box.root })),
    config: async () => config,
    client: { status: vi.fn(), generateObject },
    identify,
  };
  const worker = createDownloadOrganizer(deps);
  await browser.storage.local.set({ [ORGANIZER]: { ...cfg, ...options } });
  async function stage(named = true) {
    const result = await worker.route(item, named ? suggestion : undefined);
    const file = result!.filename.slice(3);
    box.put(file, data);
    const record = { state: 'complete', filename: '/Downloads/' + result!.filename, fileSize: data.length };
    m.search.mockResolvedValue([record]);
    return { record, file };
  }
  return { ...worker, root, box, generateObject, identify, config, deps, stage };
}
it('다단계로 복사 검증 후 원본만 제거하고 중복 알림 없이 최종 경로를 남긴다', async () => {
  const a = await setup();
  a.root.put('논문/고고학/백제.pdf', 'KEEP');
  a.box.put('private.pdf', 'PRIVATE');
  await a.stage();
  await Promise.all([a.onChanged(done), a.onChanged(done)]);
  expect(a.root.read('논문/고고학/백제 (2).pdf')).toBe(data);
  expect(a.box.list()).toEqual(['private.pdf']);
  expect(a.generateObject).toHaveBeenCalledWith(expect.objectContaining({ trigger: 'auto', prefer: 'builtin' }));
  expect(m.notify).toHaveBeenCalledOnce();
  expect(await log()).toMatchObject([{ folder: '참고자료/논문/고고학', file: '백제 (2).pdf', status: 'saved' }]);
  expect(a.identify).not.toHaveBeenCalled();
});
it('이름이 없는 PDF는 서지를 보완하고 분류 불가 시 루트에 저장한다', async () => {
  const a = await setup({ external: true, notify: false });
  a.generateObject.mockResolvedValue({ ok: false, reason: 'locked' });
  await a.stage(false);
  await a.onChanged(done);
  expect(a.root.read('확인.pdf')).toBe(data);
  expect(a.generateObject).toHaveBeenCalledWith(expect.objectContaining({ prefer: 'default' }));
  expect((await log())[0]?.status).toBe('fallback');
  expect(m.notify).not.toHaveBeenCalled();
  a.identify.mockRejectedValue(new Error());
  await a.stage(false);
  await a.onChanged(done);
  expect(a.root.read('source.pdf')).toBe(data);
});
it('PDF를 읽는 도중 외부 분류 동의를 철회하면 경로를 보내거나 이동하지 않는다', async () => {
  const a = await setup({ external: true });
  const { file } = await a.stage(false);
  a.identify.mockImplementation(async () => {
    await browser.storage.local.set({ [ORGANIZER]: cfg });
    return '확인.pdf';
  });
  await a.onChanged(done);
  expect(a.generateObject).not.toHaveBeenCalled();
  expect(a.box.read(file)).toBe(data);
});
it('초기 상태, 사이트·종류·전역 스위치, 설정과 실제 폴더가 다르면 맡지 않는다', async () => {
  const a = await setup({ report: false });
  expect(await a.route({})).toBeUndefined();
  expect(await a.route({ id: 3 })).toBeUndefined();
  expect(await a.route({ ...item, url: 'https://unknown.example/a.pdf' })).toBeUndefined();
  expect(await a.route({ ...item, url: 'https://www.khs.go.kr/a.pdf' })).toBeUndefined();
  expect(await a.route({ ...item, filename: undefined })).toBeUndefined();
  a.config.settings.enabled.paper = false;
  expect(await a.route(item)).toBeUndefined();
  a.config.settings.enabled.paper = true;
  a.deps.inbox.mockResolvedValueOnce({ pickedAt: 20, name: '..', handle: a.box.root });
  expect(await a.route(item)).toBeUndefined();
  await browser.storage.local.set({ [ORGANIZER]: { ...cfg, root: 5 } });
  expect(await a.route(item)).toBeUndefined();
  await browser.storage.local.set({ [ORGANIZER]: { ...cfg, inbox: 5 } });
  expect(await a.route(item)).toBeUndefined();
  await browser.storage.local.remove(ORGANIZER);
  expect(await a.route(item)).toBeUndefined();
});
it('보고서도 개별 설정을 따르고 이름만 정리하면 분류 모델을 부르지 않는다', async () => {
  const a = await setup({ paper: false, mode: 'flat' });
  const result = await a.route({ ...item, url: 'https://www.e-minwon.go.kr/a.pdf' }, suggestion);
  expect(result?.filename).toMatch(/^임시\//);
  const file = result!.filename.slice(3);
  a.box.put(file, data);
  m.search.mockResolvedValue([
    { state: 'complete', filename: '/Downloads/' + result!.filename, fileSize: data.length },
  ]);
  await a.onChanged(done);
  expect(a.root.read('백제.pdf')).toBe(data);
  expect(a.generateObject).not.toHaveBeenCalled();
});
it('권한이 풀렸으면 팝업을 열고 승인 신호 후 워커가 다시 떠도 이어서 처리한다', async () => {
  const a = await setup();
  const { file } = await a.stage();
  a.box.hooks.permission = 'prompt';
  m.open.mockRejectedValue(new Error());
  await a.onChanged(done);
  expect(a.box.read(file)).toBe(data);
  a.box.hooks.permission = 'granted';
  a.root.hooks.permission = 'prompt';
  await a.onChanged(done);
  expect(m.open).toHaveBeenCalledTimes(2);
  a.root.hooks.permission = 'granted';
  createDownloadOrganizer(a.deps);
  const change = m.watch.mock.calls.at(-1)![0];
  change({}, 'session');
  change({ [RESUME_ORGANIZER]: {} }, 'local');
  await browser.storage.session.set({ another: 1 });
  change({ [RESUME_ORGANIZER]: {} }, 'session');
  await vi.waitFor(() => expect(a.box.list()).toEqual([]));
});
it.each([45_000, 270_000])('느린 내장 분류 중에만 제한된 시간 동안 워커를 유지한다 (%i ms)', async (duration) => {
  const a = await setup();
  const pulse = vi.spyOn(browser.runtime, 'getPlatformInfo').mockRejectedValue(new Error());
  await a.stage();
  vi.useFakeTimers();
  try {
    a.generateObject.mockImplementation(async () => {
      await vi.advanceTimersByTimeAsync(duration);
      return { ok: false, reason: 'timeout' };
    });
    await a.onChanged(done);
    // At exactly four minutes the deadline and the last tick can run in either order.
    expect(pulse.mock.calls.length).toBeGreaterThanOrEqual(Math.min(15, duration / 15_000));
    expect(pulse.mock.calls.length).toBeLessThanOrEqual(Math.min(16, duration / 15_000));
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    pulse.mockRestore();
  }
});
it('중단·만료·진행 중인 다운로드를 처리하지 않는다', async () => {
  const a = await setup();
  expect(a.onChanged({ id: 13 })).toBeUndefined();
  await a.stage();
  await a.onChanged({ id: 13, state: { current: 'interrupted' } });
  await a.onChanged(done);
  expect(m.search).not.toHaveBeenCalled();
  const { record } = await a.stage();
  record.state = 'in_progress';
  await a.onChanged(done);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 86400001);
  await a.onChanged(done);
  clock.mockRestore();
  expect(m.search).toHaveBeenCalledOnce();
});
it.each([
  '경로',
  '이름',
  '크기',
  'HTML',
  '설정',
  '원본 변경',
  '루트',
  '임시',
  '복사 실패',
  '읽기 오류',
  '목적지 제거',
  '용량 변경',
  '비활성화',
])('%s 변경 또는 오류 시 임시 파일을 지우지 않는다', async (kind) => {
  const a = await setup();
  const { file, record } = await a.stage();
  if (kind === '경로') record.filename = '/else/' + file;
  if (kind === '이름') record.filename += 'x';
  if (kind === '크기') record.fileSize++;
  if (kind === 'HTML') a.box.put(file, '<html>xx');
  if (kind === '설정') await browser.storage.local.remove(ORGANIZER);
  if (kind === '목적지 제거') a.deps.library.mockResolvedValue({ pickedAt: 55, name: 'other', handle: a.root.root });
  if (kind === '복사 실패') a.root.hooks.corruptWrite = true;
  if (kind === '읽기 오류') a.deps.library.mockRejectedValue(new Error());
  a.generateObject.mockImplementation(async () => {
    if (kind === '원본 변경') a.box.put(file, 'REPLACED');
    if (kind === '용량 변경') a.box.put(file, 'NEW');
    if (kind === '루트') a.deps.library.mockResolvedValue({ pickedAt: 11, name: 'other', handle: a.root.root });
    if (kind === '임시') a.deps.inbox.mockResolvedValue({ pickedAt: 21, name: 'other', handle: a.box.root });
    if (kind === '비활성화') await browser.storage.local.remove(ORGANIZER);
    return { ok: false, reason: 'quota' };
  });
  await a.onChanged(done);
  expect(a.box.list()).toEqual([file]);
  expect((await log())[0]?.status).toBe('failed');
});
it('다운로드 기록이 없어지거나 중단되면 대기 항목을 정리한다', async () => {
  const a = await setup();
  for (const result of [[], [{ state: 'interrupted' }]]) {
    await a.stage();
    m.search.mockResolvedValue(result);
    await a.resume();
    expect(await browser.storage.local.get('pendingOrganizePdfs')).toEqual({ pendingOrganizePdfs: {} });
  }
});
it('저장소·알림 실패 후에도 다음 작업을 받고 최근 경로를 구분한다', async () => {
  const a = await setup();
  vi.spyOn(browser.storage.local, 'set').mockRejectedValueOnce(new Error('write'));
  await expect(a.route(item)).rejects.toThrow();
  vi.spyOn(browser.storage.local, 'get').mockRejectedValueOnce(new Error('read'));
  m.watch.mock.calls[0]![0]({ [RESUME_ORGANIZER]: {} }, 'session');
  await browser.storage.local.set({ [ORGANIZED]: [{ file: '백제.pdf', folder: '보고서', status: 'saved', at: 1 }] });
  m.notify.mockRejectedValueOnce(new Error());
  a.generateObject.mockResolvedValue({ ok: false, reason: 'quota' });
  await a.stage();
  await a.onChanged(done);
  expect((await log())[0]?.status).toBe('fallback');
  await a.stage();
  a.deps.inbox.mockResolvedValueOnce(null!);
  await a.onChanged(done);
  expect((await log())[0]?.status).toBe('failed');
  vi.restoreAllMocks();
});
it('모델 예외 시 최상위에 두고, 전역 스위치를 끄면 진행 중인 파일도 옮기지 않는다', async () => {
  const a = await setup();
  a.generateObject.mockRejectedValue(new Error('timeout'));
  await a.stage();
  await a.onChanged(done);
  expect(a.root.read('백제.pdf')).toBe(data);
  const { file } = await a.stage();
  a.config.settings.enabled.paper = false;
  await a.onChanged(done);
  expect(a.box.read(file)).toBe(data);
});
it.each([false, true])(
  '명시된 시도와 다른 분류를 차단하고 조사 지역은 내장 모델에만 전달한다 (외부 허용 %s)',
  async (external) => {
    const a = await setup({ external });
    const event = { ...item, url: 'https://www.e-minwon.go.kr/a.pdf' };
    reportLocations.set(event, { excavation: true, province: '경상북도', district: '상주시' });
    a.root.dir('발굴조사보고서/충남'.normalize('NFD'));
    const result = await a.route(event, suggestion);
    a.box.put(result!.filename.slice(3), data);
    m.search.mockResolvedValue([
      { state: 'complete', filename: '/Downloads/' + result!.filename, fileSize: data.length },
    ]);
    a.generateObject.mockResolvedValue({
      ok: true,
      provider: 'builtin',
      value: { parent: '1', add: ['충청남도', '상주'] },
    });
    await a.onChanged(done);
    const prompt = a.generateObject.mock.calls[0]![0].prompt;
    expect(prompt).not.toContain('충남');
    expect(prompt.includes('경북 상주시')).toBe(!external);
    expect(a.root.read('발굴조사보고서'.normalize('NFD') + '/백제.pdf')).toBe(data);
  },
);
it('다운로드 안의 여러 단계 경로에서 같은 폴더로 바로 정리한다', async () => {
  const a = await setup({ directPath: '연구/참고자료', inbox: 10, mode: 'flat' });
  a.deps.inbox.mockResolvedValue(await a.deps.library());
  const result = await a.route(item, suggestion);
  expect(result?.filename).toMatch(/^연구\/참고자료\//);
  const file = result!.filename.split('/').at(-1)!;
  a.root.put(file, data);
  m.search.mockResolvedValue([
    { state: 'complete', filename: '/Downloads/' + result!.filename, fileSize: data.length },
  ]);
  await a.onChanged(done);
  expect(a.root.list()).toEqual(['백제.pdf']);
  expect(a.root.read('백제.pdf')).toBe(data);
});
it('헤리포 보고서 원문은 보고서 선택을 따르고 분류에도 보고서로 전달한다', async () => {
  const a = await setup({ paper: false });
  const report = { ...item, url: 'https://heripo.app/api/basecamp/reports/r1/files/f2/download?token=test' };
  expect(await a.route({ ...report, url: 'https://heripo.app/paper.pdf' }, suggestion)).toBeUndefined();
  expect(
    await a.route({ ...report, url: 'https://example.org/api/basecamp/reports/r1/files/f2/download' }, suggestion),
  ).toBeUndefined();
  const result = await a.route(report, suggestion);
  expect(result?.filename).toMatch(/^임시\//);
  a.box.put(result!.filename.slice(3), data);
  m.search.mockResolvedValue([
    { state: 'complete', filename: '/Downloads/' + result!.filename, fileSize: data.length },
  ]);
  await a.onChanged(done);
  expect(a.generateObject.mock.calls[0]![0].prompt).toContain('Report: 백제.pdf');
  await browser.storage.local.set({ [ORGANIZER]: { ...cfg, report: false } });
  expect(await a.route(report, suggestion)).toBeUndefined();
});

it('저장 취소·다른 이름·폴더 선택은 건너뛰고 실제 이름 변경 완료 후 한 번만 안내한다', async () => {
  const a = await setup();
  await browser.storage.local.remove(ORGANIZER);
  await a.route(item, suggestion);
  await a.onChanged(done);
  expect(m.search).not.toHaveBeenCalled();
  const worker = createDownloadOrganizer({ ...a.deps, library: async () => null });
  const { route, onChanged } = worker;
  await route(item);
  await route(item, { ...suggestion, filename: 'note.txt' });
  await route(item, { ...suggestion, filename: 'source.pdf' });
  await onChanged(done);
  expect(m.search).not.toHaveBeenCalled();
  await route(item, suggestion);
  await onChanged({ id: item.id, state: { current: 'interrupted' } });
  await onChanged(done);
  expect(m.search).not.toHaveBeenCalled();
  for (const record of [[], [{ state: 'complete', filename: 'user.pdf' }]]) {
    await route(item, suggestion);
    m.search.mockResolvedValueOnce(record);
    await onChanged(done);
  }
  expect(m.open).not.toHaveBeenCalled();
  await route({ ...item, filename: undefined }, suggestion);
  await route({ ...item, id: 14 }, suggestion);
  m.search.mockResolvedValue([{ state: 'complete', filename: '/foo/백제 (1).pdf'.normalize('NFD') }]);
  m.open.mockRejectedValueOnce(new Error('no window'));
  await Promise.all([onChanged(done), onChanged({ ...done, id: 14 })]);
  await route(item, suggestion);
  await onChanged(done);
  expect(m.open).toHaveBeenCalledOnce();
  expect(await browser.storage.local.get('organizerInvite')).toEqual({ organizerInvite: true });
});
it('첫 저장 중 안내를 닫았으면 다시 열지 않는다', async () => {
  const a = await setup();
  await browser.storage.local.remove(ORGANIZER);
  await a.route(item, suggestion);
  await browser.storage.local.set({ dismissOrganizer: true });
  await a.onChanged(done);
  expect(m.open).not.toHaveBeenCalled();
});
