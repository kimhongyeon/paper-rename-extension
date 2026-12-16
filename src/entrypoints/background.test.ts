import { beforeEach, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import background from './background';
import { createDownloadOrganizer } from '../core/background/download-organizer';
import { createModelResume, RESUME_ALARM, RESUME_SIGNAL } from '../core/background/model-resume';
import { createAutoFixBackground } from '../core/background/auto-fix-background';
import { createLlmBackground } from '../core/background/llm-background';
import { createExternalProvider } from '../core/llm/providers/external/provider';
import { createLlmClient } from '../core/llm/client';
import { createUsageGate } from '../core/llm/usage/ledger';
import { createPaperBackground } from '../core/background/paper-background';
import { createReportBackground } from '../core/background/report-background';
import { startBackground } from '../core/background/start';
import { createAutoAccess, ACCESS_PORT } from '../core/background/auto-access';
import { viewerKey } from '../core/download/viewer-pdf';
import { createOffscreenPdfClient } from '../core/library/offscreen-pdf';
import { createRulePopup } from '../core/background/rule-popup';
import { createRuleSuggestion } from '../core/background/rule-suggestion';
import { DEFAULT_SETTINGS } from '../core/config/settings';

const m = vi.hoisted(() => ({
  report: vi.fn(),
  skip: vi.fn(),
  disabled: vi.fn(),
  allowed: vi.fn(),
  focused: vi.fn(),
  activated: vi.fn(),
  focusChanged: vi.fn(),
  connect: vi.fn(),
  request: vi.fn(),
  run: vi.fn(),
  resume: vi.fn(),
  add: vi.fn(),
  check: vi.fn(),
  start: vi.fn(),
  cancel: vi.fn(),
  save: vi.fn(),
  has: vi.fn(),
  estimate: vi.fn(),
  learn: vi.fn(),
  model: vi.fn(),
  ping: vi.fn(),
  route: vi.fn(),
  organized: vi.fn(),
  finish: vi.fn(),
  fixChanged: vi.fn(),
  resolve: vi.fn(),
  load: vi.fn(),
  fetch: vi.fn(),
  read: vi.fn(),
  render: vi.fn(),
  release: vi.fn(),
  status: vi.fn(),
  clear: vi.fn(),
  autoPage: vi.fn(),
  takeSlot: vi.fn(),
  onAlarm: vi.fn(),
  onConnect: vi.fn(),
  onChanged: vi.fn(),
  query: vi.fn(),
  tab: vi.fn(),
  search: vi.fn(),
  open: vi.fn(),
  contains: vi.fn(),
  alarm: vi.fn(),
  schedule: vi.fn(),
  unschedule: vi.fn(),
  contexts: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  send: vi.fn(),
}));
vi.mock('../core/background/start', () => ({
  createActionState: () => ({ report: m.report }),
  startBackground: vi.fn(),
}));
vi.mock('../core/background/site-badge', () => ({
  startSiteControls: () => ({ skip: m.skip, disabled: m.disabled, allowed: m.allowed }),
}));
vi.mock('../core/background/rule-popup', async (original) => {
  const actual = await original<typeof import('../core/background/rule-popup')>();
  return { ...actual, createRulePopup: vi.fn(actual.createRulePopup) };
});
vi.mock('../core/background/rule-suggestion', async (original) => {
  const actual = await original<typeof import('../core/background/rule-suggestion')>();
  return { ...actual, createRuleSuggestion: vi.fn(actual.createRuleSuggestion) };
});
vi.mock('../core/background/paper-background', () => ({
  createPaperBackground: vi.fn(() => ({
    hasLlmEstimate: m.has,
    saveLlmEstimate: m.save,
    estimateKeyOf: () => 'key',
    extractPaperId: () => '',
  })),
}));
vi.mock('../core/background/report-background', () => ({ createReportBackground: vi.fn() }));
vi.mock('../core/sites/allowed-registration', () => ({ startAllowedRegistration: vi.fn() }));
vi.mock('../core/config/migrate-legacy', async (original) => ({
  ...(await original<typeof import('../core/config/migrate-legacy')>()),
  migrateLegacySettings: async () => {
    throw new Error();
  },
}));
vi.mock('../core/background/vault-background', () => ({
  createVaultBackground: () => ({}),
  promiseArea: (area: unknown) => area,
}));
vi.mock('../core/background/auto-access', async (original) => ({
  ...(await original<typeof import('../core/background/auto-access')>()),
  createAutoAccess: vi.fn(() => ({ connect: m.connect, request: m.request })),
}));
vi.mock('../core/background/model-resume', async (original) => ({
  ...(await original<typeof import('../core/background/model-resume')>()),
  createModelResume: vi.fn(() => ({ add: m.add, check: m.check, start: m.start, cancel: m.cancel })),
}));
vi.mock('../core/background/folder-checks', () => ({ startFolderChecks: vi.fn() }));
vi.mock('../core/library/folder-store', () => ({ createFolderStore: () => ({ load: m.load }) }));
vi.mock('../core/background/download-organizer', () => ({
  createDownloadOrganizer: vi.fn(() => ({
    route: m.organized,
    onChanged: m.finish,
    resume: async () => {
      throw new Error('startup');
    },
  })),
}));
vi.mock('../core/background/auto-fix-background', () => ({
  createAutoFixBackground: vi.fn(() => ({ route: m.route, resume: m.resume, onChanged: m.fixChanged })),
}));
vi.mock('../core/background/llm-background', () => ({
  createLlmBackground: vi.fn(() => ({ takeAutoSlot: m.takeSlot })),
  isAutoExtractPage: m.autoPage,
}));
vi.mock('../core/background/page-tasks', () => ({ estimateBib: m.estimate, learnSite: m.learn }));
vi.mock('../core/llm/providers/external/provider', () => ({ createExternalProvider: vi.fn(() => ({ ping: m.ping })) }));
vi.mock('../core/llm/providers/chrome-builtin', () => ({
  createChromeBuiltinProvider: () => ({ status: async () => ({ capabilities: { vision: false } }) }),
  globalLanguageModel: m.model,
  imageInputs: { image: true },
}));
vi.mock('../core/llm/client', () => ({ createLlmClient: vi.fn() }));
vi.mock('../core/llm/run-task', () => ({ runLlmTask: m.run }));
vi.mock('../core/llm/usage/ledger', () => ({
  createUsageLedger: vi.fn(),
  createUsageGate: vi.fn(() => ({ status: m.status, clear: m.clear })),
}));
vi.mock('../core/library/offscreen-pdf', () => ({
  OFFSCREEN_PATH: '/offscreen.html',
  createOffscreenPdfClient: vi.fn(() => ({ read: m.read, render: m.render, release: m.release })),
}));
vi.mock('../core/net/crossref-fetch', () => ({ fetchCrossrefWork: m.fetch }));
vi.mock('../core/pdf/resolve-bib', () => ({ resolveBib: m.resolve, createCrossrefSession: (fetch: unknown) => fetch }));

const url = 'https://www.riss.kr/article';
const page = { kind: 'page', url, tabId: 1, key: 'key' } as const;
const pdf = { kind: 'pdf', id: 2, filename: 'a.pdf', fileSize: 123, pickedAt: 1, lastModified: 2, scan: true } as const;
const config = { activeExternal: 'openai', autoEnrichExternal: true, preferExternal: true };
vi.mock('wxt/browser', async (original) => {
  const { browser } = await original<typeof import('wxt/browser')>();
  const api = {
    storage: { ...browser.storage, onChanged: { addListener: m.onChanged } },
    runtime: {
      id: 'ext',
      getURL: (p: string) => 'chrome-extension://ext' + p,
      onConnect: { addListener: m.onConnect },
      getContexts: m.contexts,
      sendMessage: m.send,
    },
    tabs: { get: m.tab, query: m.query, onActivated: { addListener: m.activated } },
    windows: { getLastFocused: m.focused, onFocusChanged: { addListener: m.focusChanged } },
    permissions: { contains: m.contains },
    alarms: { onAlarm: { addListener: m.onAlarm }, get: m.alarm, create: m.schedule, clear: m.unschedule },
    action: { openPopup: m.open },
    downloads: { search: m.search },
    offscreen: { createDocument: m.create, closeDocument: m.close },
  };
  return { browser: api };
});
beforeEach(() => {
  vi.resetAllMocks();
  m.query.mockResolvedValue([{ id: 1, url }]);
  m.focused.mockResolvedValue({ id: 9, focused: true });
  m.allowed.mockResolvedValue(true);
  m.tab.mockResolvedValue({ url });
  m.autoPage.mockReturnValue(true);
  m.takeSlot.mockResolvedValue(true);
  m.request.mockResolvedValue(true);
  m.has.mockImplementation((_, done) => done(false));
  m.save.mockImplementation((_, _fields, done) => done(true));
  m.model.mockReturnValue({ availability: async () => 'downloadable' });
  m.add.mockResolvedValue(undefined);
  m.start.mockResolvedValue(undefined);
  m.check.mockResolvedValue(undefined);
  m.cancel.mockResolvedValue(undefined);
  background.main();
  return () => vi.restoreAllMocks();
});
const resume = () => vi.mocked(createModelResume).mock.calls[0]![0];
const fix = () => vi.mocked(createAutoFixBackground).mock.calls[0]![0];
const llm = () => vi.mocked(createLlmBackground).mock.calls[0]![0];
const hooks = () => vi.mocked(startBackground).mock.calls[0]![2]!;
it('스위치와 팝업 연결을 전달하고 다른 출처는 무시한다', async () => {
  vi.mocked(createPaperBackground).mock.calls[0]![0]!.onEnabledChange!(false);
  vi.mocked(createReportBackground).mock.calls[0]![0]!.onEnabledChange!(true);
  expect(m.report.mock.calls).toEqual([
    ['paper', false],
    ['report', true],
  ]);
  const connect = m.onConnect.mock.calls[0]![0];
  const port = { name: ACCESS_PORT, sender: { id: 'ext', url: browser.runtime.getURL('/popup.html') } };
  connect({});
  connect({ name: ACCESS_PORT });
  connect({ ...port, sender: { id: 'ext', url } });
  connect(port);
  expect(m.connect.mock.calls).toEqual([[port]]);
  await vi.mocked(createAutoAccess).mock.calls[0]![0]();
  expect(m.open).toHaveBeenCalledOnce();
});

it('추출 규칙 제안은 포커스된 창의 활성 탭과 사이트 설정을 확인하고 그 창에 연다', async () => {
  const popup = vi.mocked(createRulePopup).mock.calls[0]![0];
  expect(m.activated).toHaveBeenCalledOnce();
  expect(m.focusChanged).toHaveBeenCalledOnce();
  expect(await popup.current()).toEqual({ id: 1, url });
  expect(m.query).toHaveBeenCalledWith({ active: true, windowId: 9 });
  m.focused.mockResolvedValueOnce({ id: 9, focused: false });
  expect(await popup.current()).toBeUndefined();
  m.focused.mockResolvedValueOnce({ focused: true });
  expect(await popup.current()).toBeUndefined();
  expect(await popup.enabled(url)).toBe(true);
  m.allowed.mockResolvedValueOnce(false);
  expect(await popup.enabled(url)).toBe(false);
  m.disabled.mockReturnValueOnce(true);
  expect(await popup.enabled(url)).toBe(false);
  await browser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, enabled: { paper: false, report: true } } });
  expect(await popup.enabled(url)).toBe(false);
  await popup.open(9);
  expect(m.open).toHaveBeenCalledWith({ windowId: 9 });
});

it('규칙 생성은 자동 실행 한도를 지키고 중단된 사이트 작업을 같은 경로로 재검사한다', async () => {
  const deps = vi.mocked(createRuleSuggestion).mock.calls[0]![0];
  const payload = { task: 'learn-site', input: { text: '제목' } };
  m.takeSlot.mockResolvedValueOnce(false);
  expect(await deps.run(payload)).toEqual({ ok: false, reason: 'error' });
  expect(m.run).not.toHaveBeenCalled();
  m.run.mockResolvedValueOnce({ ok: true, value: {}, provider: 'chrome-builtin' });
  expect(await deps.run(payload)).toMatchObject({ ok: true });
  expect(m.run).toHaveBeenCalledWith(undefined, expect.anything(), payload, undefined, 'auto', m.takeSlot);

  m.autoPage.mockReturnValue(false);
  await llm().suggestRule!(url, 1);
  await resume().run({ kind: 'rule', url, tabId: 1, key: '' });
  expect(m.learn).not.toHaveBeenCalled();
});
it('직접 받은 PDF의 예약 이름은 한 번만 소비한다', async () => {
  const item = { id: 1, url, byExtensionId: 'ext', mime: 'application/pdf' };
  const key = await viewerKey(url);
  await browser.storage.session.set({ [key]: { filename: 'paper.pdf', time: Date.now() } });
  expect(await hooks().skip!(item)).toBe(false);
  expect(await hooks().route(item, undefined)).toMatchObject({ filename: 'paper.pdf' });
  expect(await hooks().route(item, undefined)).toBeUndefined();
  const other = { ...item, byExtensionId: 'other' };
  m.skip.mockResolvedValue(true);
  expect(await hooks().skip!(other)).toBe(true);
  await hooks().route(other, undefined);
  await hooks().route({ ...item, url: 'blob:test' }, undefined);
  expect(m.route).toHaveBeenCalledTimes(2);
});
it('외부 연결 설정, 권한, 사용량과 추정 결과를 중계한다', async () => {
  await browser.storage.local.set({ llmConfig: config });
  const client = vi.mocked(createLlmClient).mock.calls[0]![0];
  expect(await client.autoExternal!()).toBe(true);
  expect(await client.preferExternal!()).toBe(true);
  const provider = vi.mocked(createExternalProvider).mock.calls[0]![0];
  m.contains.mockRejectedValueOnce(new Error()).mockResolvedValue(true);
  expect(await provider.hasPermission('https://api.openai.com')).toBe(false);
  expect(await provider.hasPermission('https://api.openai.com')).toBe(true);
  await llm().testConnection!();
  expect(m.ping).toHaveBeenCalledOnce();
  const usage = llm().usage!;
  const settings = await vi.mocked(createUsageGate).mock.calls[0]![0].settings();
  await usage.save(settings);
  expect(await browser.storage.local.get('llmUsageLimits')).toEqual({ llmUsageLimits: settings });
  await usage.status();
  await usage.clear();
  expect(m.status).toHaveBeenCalledOnce();
  expect(m.clear).toHaveBeenCalledOnce();
  const estimates = llm().estimates!;
  m.disabled.mockReturnValueOnce(true);
  expect(estimates.keyFor(url, '', 'title')).toBe('');
  expect(estimates.keyFor(url, '', 'title')).toBeTruthy();
  const done = vi.fn();
  estimates.save('key', { titleMain: 'title' }, done, 'builtin');
  expect(done).toHaveBeenCalledWith(true);
});
it('같은 탭과 공급자에서만 접근 허용 후 계속한다', async () => {
  const ask = llm().requestAccess!;
  expect(await ask(url, 1)).toBe(false);
  await browser.storage.local.set({ llmConfig: { autoEnrichExternal: true } });
  expect(await ask(url, 1)).toBe(false);
  await browser.storage.local.set({ llmConfig: config });
  expect(await ask(url, 2)).toBe(false);
  expect(await ask(url + 'x', 1)).toBe(false);
  m.disabled.mockReturnValueOnce(true);
  expect(await ask(url, 1)).toBe(false);
  m.request.mockResolvedValueOnce(false);
  expect(await ask(url, 1)).toBe(false);
  expect(await ask(url, 1)).toBe(true);
  for (const change of [
    { autoEnrichExternal: false },
    { activeExternal: 'google' },
    { compatibleBaseUrl: 'https://other.example' },
  ]) {
    m.request.mockImplementationOnce(async () => {
      await browser.storage.local.set({ llmConfig: { ...config, ...change } });
      return true;
    });
    expect(await ask(url, 1)).toBe(false);
    await browser.storage.local.set({ llmConfig: config });
  }
});
it('자동 보정에서 PDF 문서를 재사용하고 작업 뒤 닫는다', async () => {
  const f = fix();
  m.search.mockResolvedValue([{ id: 2 }]);
  expect(await f.searchDownload(2)).toMatchObject({ id: 2 });
  await f.loadFolder();
  expect(m.load).toHaveBeenCalledOnce();
  expect(await f.settings()).toHaveProperty('downloadFolder');
  vi.spyOn(browser.storage.sync, 'get').mockRejectedValueOnce(new Error());
  const naming = await f.naming();
  expect(naming.limits.maxChars).toBe(naming.maxFilenameLength);
  const off = vi.mocked(createOffscreenPdfClient).mock.calls[0]![0];
  m.contexts.mockResolvedValue([]);
  m.create.mockResolvedValue(undefined);
  await Promise.all([off.ensure(), off.ensure()]);
  expect(m.create).toHaveBeenCalledOnce();
  m.contexts.mockResolvedValue([{}]);
  await off.ensure();
  expect(m.create).toHaveBeenCalledOnce();
  await off.send({ type: 'paper-rename-offscreen-pdf', op: 'release' });
  expect(m.send).toHaveBeenCalledOnce();
  m.close.mockRejectedValue(new Error());
  await f.pdf.read('a.pdf');
  await f.pdf.render('a.pdf');
  await f.pdf.release();
  expect(m.read).toHaveBeenCalledWith('a.pdf');
  expect(m.render).toHaveBeenCalledWith('a.pdf');
  expect(m.release).toHaveBeenCalledOnce();
  expect(m.close).toHaveBeenCalledOnce();
  await f.crossref('10.1234/test');
  expect(m.fetch).toHaveBeenCalledWith('10.1234/test', { signal: undefined });
});
it('권한·잠금이 해결된 요청만 외부로 재시도하고 모델 준비 후에는 내장으로 재개한다', async () => {
  const f = fix(),
    input = { text: 'title' };
  expect(await f.canReadImage()).toBe(false);
  await browser.storage.local.set({ llmConfig: config });
  expect(await f.canReadImage()).toBe(true);
  const ok = { ok: true };
  m.run.mockResolvedValue(ok);
  for (const [task, reason, kind] of [
    ['ocr-bib', 'locked', 'scan'],
    ['pdf-bib', 'no-permission', 'pdf'],
  ] as const) {
    m.run.mockResolvedValueOnce({ ok: false, reason });
    expect(await f.runTask(task, input)).toEqual(ok);
    expect(m.request).toHaveBeenLastCalledWith(kind);
    expect(m.run.mock.lastCall![2]).toMatchObject({ task, prefer: 'external' });
  }
  await f.resumeTask!('pdf-bib', input);
  expect(m.run.mock.lastCall![2]).toMatchObject({ prefer: 'builtin' });
  const failure = { ok: false, reason: 'locked' };
  m.run.mockResolvedValueOnce(failure).mockResolvedValueOnce({ ...failure, reason: 'timeout' });
  expect(await f.runTask('pdf-bib', input, AbortSignal.abort())).toEqual(failure);
  expect(await f.runTask('pdf-bib', input)).toMatchObject({ reason: 'timeout' });
  expect(await f.runTask('pdf-bib', input)).toEqual(ok);
  m.run.mockResolvedValueOnce(failure);
  m.request.mockResolvedValueOnce(false);
  expect(await f.runTask('pdf-bib', input)).toEqual(failure);
  expect(m.request).toHaveBeenCalledTimes(3);
});
it('모델이 없거나 내려받을 수 있는 상태를 구분하고 페이지와 스캔 작업을 보관한다', async () => {
  m.model.mockReturnValueOnce(undefined);
  expect(await resume().availability(false)).toBe('unavailable');
  m.model.mockReturnValueOnce(undefined);
  llm().offerDownload!(url, 1, 'key');
  await vi.waitFor(() => expect(m.model).toHaveBeenCalledTimes(2));
  expect(m.add).not.toHaveBeenCalled();
  llm().offerDownload!(url, 1, 'key');
  await vi.waitFor(() => expect(m.request).toHaveBeenCalledWith('download'));
  expect(m.add).toHaveBeenCalledWith(page, false);
  m.model.mockReturnValue({ availability: async () => 'downloading' });
  fix().offerDownload!(pdf);
  await vi.waitFor(() => expect(m.add).toHaveBeenCalledWith(pdf, true));
});
it('스캔 안내는 활성 페이지 없이도 가능하며 작업 저장 실패를 흡수한다', async () => {
  fix().offerDownload!(pdf);
  await vi.waitFor(() => expect(m.request).toHaveBeenCalledWith('download-scan'));
  m.add.mockRejectedValue(new Error());
  fix().offerDownload!(pdf);
  llm().offerDownload!(url, 1, 'key');
  await vi.waitFor(() => expect(m.add).toHaveBeenCalledTimes(3));
});
it('재개 알람 중복 등록과 무관한 저장소 이벤트를 거른다', async () => {
  const { watch } = resume();
  await watch(false);
  await watch(true);
  m.alarm.mockResolvedValue({});
  await watch(true);
  expect(m.unschedule).toHaveBeenCalledWith(RESUME_ALARM);
  expect(m.schedule.mock.calls).toEqual([[RESUME_ALARM, { periodInMinutes: 0.5 }]]);
  const alarm = m.onAlarm.mock.calls[0]![0];
  m.check.mockRejectedValue(new Error());
  alarm({ name: 'unrelated' });
  alarm({ name: RESUME_ALARM });
  expect(m.check).toHaveBeenCalledOnce();
  const changed = m.onChanged.mock.calls[0]![0];
  changed({}, 'session');
  changed({ [RESUME_SIGNAL]: { newValue: { action: 'cancel' } } }, 'sync');
  expect(m.cancel).not.toHaveBeenCalled();
  const signal = (action: string, job?: unknown) =>
    changed({ [RESUME_SIGNAL]: { newValue: { action, job } } }, 'session');
  m.cancel.mockRejectedValue(new Error());
  signal('cancel');
  signal('start');
  expect(m.cancel).toHaveBeenCalledOnce();
  expect(m.start).toHaveBeenCalledOnce();
  for (const kind of ['estimate', 'learn']) {
    signal('start', { kind, url, tabId: 1 });
    await vi.waitFor(() => expect(m.add).toHaveBeenCalledWith({ ...page, kind }, true));
  }
  expect(m.request).not.toHaveBeenCalled();
});
it('재개 직전 파일과 사이트 상태를 다시 확인한다', async () => {
  m.search.mockResolvedValueOnce([]).mockResolvedValue([{ id: 2 }]);
  m.skip.mockResolvedValueOnce(true).mockResolvedValue(false);
  for (let i = 0; i < 3; i++) await resume().run(pdf);
  expect(m.resume.mock.calls).toEqual([[pdf]]);
});
it('탭 이동, 사이트 차단, 추정값 존재, 분석 중 이동에 대해 덮어쓰지 않는다', async () => {
  const { run } = resume();
  m.tab.mockResolvedValueOnce({ url: 'about:blank' });
  await run(page);
  m.skip.mockResolvedValueOnce(true);
  await run(page);
  m.autoPage.mockReturnValueOnce(false);
  await run(page);
  m.has.mockImplementationOnce((_, done) => done(true));
  await run(page);
  expect(m.estimate).not.toHaveBeenCalled();
  m.estimate.mockResolvedValue({ ok: true, fields: { titleMain: 'A' } });
  m.tab.mockResolvedValueOnce({ url }).mockResolvedValueOnce({ url: 'about:blank' });
  await run(page);
  m.has.mockImplementationOnce((_, done) => done(false)).mockImplementationOnce((_, done) => done(true));
  await run(page);
  expect(m.save).not.toHaveBeenCalled();
});
it('자동 추정과 수동 추정·학습에서 내장 모델을 사용하고 수동 결과만 세션에 남긴다', async () => {
  const { run } = resume();
  const result = { ok: true, fields: { titleMain: 'A' } };
  m.run.mockResolvedValue(result);
  m.estimate.mockImplementation((_, _prefer, execute) => execute({ task: 'extract-bib' }));
  m.learn.mockImplementation((_, execute) => execute({ task: 'learn-adapter' }));
  await run(page);
  expect(m.run.mock.lastCall!.slice(2)).toEqual([
    { task: 'extract-bib', prefer: 'builtin' },
    undefined,
    'auto',
    expect.any(Function),
  ]);
  expect(m.save).toHaveBeenCalledOnce();
  expect(await browser.storage.session.get('builtinResult:page:1')).toEqual({});
  for (const kind of ['estimate', 'learn'] as const) {
    await run({ ...page, kind, key: '' });
    const key = 'builtinResult:' + kind + ':1';
    expect(await browser.storage.session.get(key)).toMatchObject({ [key]: { url, result } });
    expect(m.run.mock.lastCall!.slice(4)).toEqual(['user', undefined]);
  }
  m.run.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, adapter: {} });
  await run(page);
  await run({ ...page, kind: 'learn' });
  expect(m.save).toHaveBeenCalledOnce();
});

it('자동 정리가 기존 저장 위치보다 우선하고 완료 이벤트를 두 처리기에 전달한다', async () => {
  const item = { id: 12, url: 'https://www.kci.go.kr/a.pdf' };
  m.organized.mockResolvedValue({ filename: 'Inbox/a.pdf' });
  expect(await hooks().route(item, undefined)).toMatchObject({ filename: 'Inbox/a.pdf' });
  expect(await hooks().route({ ...item, byExtensionId: browser.runtime.id }, undefined)).toMatchObject({
    filename: 'Inbox/a.pdf',
  });
  expect(m.route).not.toHaveBeenCalled();
  hooks().onChanged({ id: 12 });
  expect(m.finish).toHaveBeenCalledWith({ id: 12 });
  expect(m.fixChanged).toHaveBeenCalledWith({ id: 12 });
});
it('전용 임시 폴더에 받은 원문은 내장 서지 추출을 사용하고 보고서와 논문 양식을 구분한다', async () => {
  const organizer = vi.mocked(createDownloadOrganizer).mock.calls[0]![0];
  await organizer.inbox();
  await organizer.library();
  expect(m.load).toHaveBeenCalledTimes(2);
  const cfg = await organizer.config();
  m.read.mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
  m.close.mockRejectedValue(new Error());
  expect(await organizer.identify('tmp.pdf', false, cfg)).toBeNull();
  m.resolve
    .mockResolvedValueOnce({ status: 'unresolved' })
    .mockResolvedValueOnce({ status: 'resolved', fields: {} })
    .mockResolvedValue({ status: 'resolved', fields: { titleMain: '부여 유적', authors: ['김철수'], year: '2026' } });
  cfg.settings.useCrossref = false;
  expect(await organizer.identify('tmp.pdf', false, cfg)).toBeNull();
  expect(await organizer.identify('tmp.pdf', false, cfg)).toBeNull();
  const deps = m.resolve.mock.calls[0]![1];
  expect(deps.crossrefConsent).toBe('denied');
  await deps.runTask('pdf-bib', { text: 'test' });
  expect(m.run.mock.calls.at(-1)?.[2]).toMatchObject({ prefer: 'builtin' });
  await deps.renderFirstPage();
  expect(m.render).toHaveBeenCalledWith('tmp.pdf', true);
  await deps.crossref('10.0000/test');
  expect(m.fetch).toHaveBeenCalledOnce();
  cfg.settings.useCrossref = true;
  for (const report of [true, false]) expect(await organizer.identify('tmp.pdf', report, cfg)).toContain('부여 유적');
  expect(m.resolve.mock.calls.at(-1)![1].crossrefConsent).toBe('granted');
  expect(m.release).toHaveBeenCalledTimes(5);
});
it('자체 확인 파일만 요청한 경로로 보낸다', async () => {
  const token = crypto.randomUUID();
  const item = { id: 101, url: 'data:text/plain,PaperRename-' + token, byExtensionId: browser.runtime.id };
  expect(await hooks().route(item, undefined)).toBeUndefined();
  await browser.storage.session.set({ ['folderProbe:' + token]: '자료' });
  expect(await hooks().route(item, undefined)).toMatchObject({ filename: '자료/' + token + '.txt' });
});
