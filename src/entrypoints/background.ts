import '../core/config/zod-jitless';
import { createDownloadOrganizer } from '../core/background/download-organizer';
import { inboxStore } from '../core/library/organizer-config';
import { resolveBib } from '../core/pdf/resolve-bib';
import { renderPaperFilename } from '../core/format/filename';
import { defineBackground } from '#imports';
import { probeSuggestion } from '../core/download/folder-probe';
import { viewerKey, viewerSuggestion } from '../core/download/viewer-pdf';
import { browser } from 'wxt/browser';
import { startSiteControls } from '../core/background/site-badge';
import { createActionState, startBackground, type ExtensionApi } from '../core/background/start';
import { createPaperBackground } from '../core/background/paper-background';
import { createReportBackground } from '../core/background/report-background';
import { startAllowedRegistration, type RegistrationApi } from '../core/sites/allowed-registration';
import { migrateLegacySettings } from '../core/config/migrate-legacy';
import { ACCESS_PORT, createAutoAccess, createDownloadOffer, type AccessTask } from '../core/background/auto-access';
import { createRulePopup } from '../core/background/rule-popup';
import { createRuleSuggestion } from '../core/background/rule-suggestion';
import { estimateBib, learnSite } from '../core/background/page-tasks';
import {
  createModelResume,
  RESUME_ALARM,
  RESUME_SIGNAL,
  type ManualRequest,
  type PageJob,
  type ResumeJob,
} from '../core/background/model-resume';
import { createLlmBackground, isAutoExtractPage } from '../core/background/llm-background';
import { createVaultBackground, promiseArea, type VaultBackgroundApi } from '../core/background/vault-background';
import { LLM_CONFIG_STORAGE_KEY, llmPermissionPatterns, parseLlmConfig } from '../core/llm/llm-config';
import { createExternalProvider } from '../core/llm/providers/external/provider';
import { createLlmClient } from '../core/llm/client';
import { createChromeBuiltinProvider, globalLanguageModel, imageInputs } from '../core/llm/providers/chrome-builtin';
import { LLM_TASKS } from '../core/llm/tasks';
import { createUsageGate, createUsageLedger } from '../core/llm/usage/ledger';
import { LLM_USAGE_STORAGE_KEY, parseUsageSettings } from '../core/llm/usage/limits';
import { paperKeyOf } from '../core/match/user-edits';
import { createFolderStore } from '../core/library/folder-store';
import { startFolderChecks } from '../core/background/folder-checks';
import { createAutoFixBackground } from '../core/background/auto-fix-background';
import { createOffscreenPdfClient, OFFSCREEN_PATH } from '../core/library/offscreen-pdf';
import { createRenameJournal, KEEP_RUNS } from '../core/library/rename-journal';
import { loadRuntimeConfig, type RuntimeConfig } from '../core/config/runtime-settings';
import { runLlmTask, type LlmRunPayload } from '../core/llm/run-task';
import { createCrossrefSession } from '../core/pdf/resolve-bib';
import { fetchCrossrefWork } from '../core/net/crossref-fetch';
import { filenameByteLimit } from '../core/format/byte-limit';

export default defineBackground(() => {
  const api = browser as unknown as ExtensionApi;
  const action = createActionState(api);
  const sites = startSiteControls();
  const paper = createPaperBackground({
    siteDisabled: sites.disabled,
    onEnabledChange: (enabled: boolean) => action.report('paper', enabled),
  });
  const report = createReportBackground({
    siteDisabled: sites.disabled,
    onEnabledChange: (enabled: boolean) => action.report('report', enabled),
  });
  // 5.1(PLAN.md 11.3): LLM 래퍼와 메시지 경로. 5.2: 크롬 내장 모델(서비스 워커에서 바로 쓴다). 5.9: 외부 모델.
  // 5.4: 자동 실행의 AI 추정은 논문 쪽 저장소에 넣는다(논문 쪽은 core/llm을 모른다).
  // 5.8: 키 보관소. 시작할 때마다 storage.local을 확장 화면 전용으로 막는다(vault-background).
  const vault = createVaultBackground(browser as unknown as VaultBackgroundApi);
  // 5.9: 외부 제공자(활성 제공자 하나, 설정은 local:llmConfig, 키는 보관소, 호스트 권한은 연결할 때 화면이 받는다)
  const local = promiseArea((browser as unknown as VaultBackgroundApi).storage.local);
  const session = promiseArea((browser as unknown as VaultBackgroundApi).storage.session);
  const readConfig = async () => parseLlmConfig((await local.get(LLM_CONFIG_STORAGE_KEY))[LLM_CONFIG_STORAGE_KEY]);
  // 6.6b(PLAN.md 11.10): 외부 LLM 사용 한도. 기록은 IndexedDB, 한도 설정은 local:llmUsageLimits
  const usage = createUsageGate({
    ledger: createUsageLedger(),
    settings: async () => parseUsageSettings((await local.get(LLM_USAGE_STORAGE_KEY))[LLM_USAGE_STORAGE_KEY]),
  });
  const external = createExternalProvider({
    usage,
    vault: vault.vault,
    config: readConfig,
    hasPermission: (origin) =>
      browser.permissions.contains({ origins: llmPermissionPatterns(origin) }).catch(() => false),
  });
  const autoExternal = async () => (await readConfig()).autoEnrichExternal;
  const builtin = createChromeBuiltinProvider();
  const client = createLlmClient({
    providers: { builtin, external },
    preferExternal: async () => (await readConfig()).preferExternal,
    autoExternal,
  });
  const access = createAutoAccess(async () => browser.action.openPopup());
  const offerDownload = createDownloadOffer(local, access.request);
  browser.runtime.onConnect.addListener((port) => {
    if (
      port.name !== ACCESS_PORT ||
      port.sender?.id !== browser.runtime.id ||
      port.sender.url !== browser.runtime.getURL('/popup.html')
    )
      return;
    access.connect(port);
  });
  async function currentPage(pageUrl?: string, tabId?: number) {
    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.id === tabId && tab?.url === pageUrl && !!pageUrl && !sites.disabled(pageUrl);
  }
  async function requestAccess(task: AccessTask, pageUrl?: string, tabId?: number) {
    const config = await readConfig();
    if (!config.autoEnrichExternal || !config.activeExternal) return false;
    const current = () => task !== 'page' || currentPage(pageUrl, tabId);
    if (!(await current()) || !(await access.request(task))) return false;
    const latest = await readConfig();
    return (
      latest.autoEnrichExternal &&
      config.activeExternal === latest.activeExternal &&
      config.compatibleBaseUrl === latest.compatibleBaseUrl &&
      (await current())
    );
  }
  const llm = createLlmBackground({
    suggestRule: (url, id) => suggestRule(url, id),
    offerDownload: (url, tabId, key) => void defer({ kind: 'page', url, tabId, key }).catch(() => undefined),
    requestAccess: (url, id) => requestAccess('page', url, id),
    client,
    tasks: LLM_TASKS,
    vault,
    autoRuns: { session, autoExternal },
    testConnection: () => external.ping(),
    usage: {
      status: () => usage.status(),
      save: (settings) => local.set({ [LLM_USAGE_STORAGE_KEY]: settings }),
      clear: () => usage.clear(),
    },
    estimates: {
      keyFor: (pageUrl, doi, title) =>
        sites.disabled(pageUrl)
          ? ''
          : paperKeyOf({ pageUrl, metadata: { doi, titleMain: title } }, paper.extractPaperId),
      has: paper.hasLlmEstimate,
      save: (key, fields, callback, provider) => paper.saveLlmEstimate(key, fields, callback, provider),
    },
  });
  // 6.9(PLAN.md 12.5): 다운로드 후 자동 보정(기본 꺼짐). PDF는 offscreen 문서가 고른 폴더에서 직접 읽는다(V32 (가)).
  const folders = createFolderStore();
  const runtimeConfig = () =>
    new Promise<RuntimeConfig>((resolve) =>
      loadRuntimeConfig(
        (keys, callback) =>
          void browser.storage.sync.get(keys).then(
            (items) => callback(items),
            () => callback(undefined),
          ),
        resolve,
      ),
    );
  let creating: Promise<void> | null = null;
  const ensureOffscreen = async () => {
    const url = browser.runtime.getURL(OFFSCREEN_PATH as '/');
    const contexts = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    if (contexts.length) return;
    creating ??= browser.offscreen
      .createDocument({
        url: OFFSCREEN_PATH.slice(1),
        reasons: ['WORKERS'],
        justification: 'Read downloaded PDF files in the folder the user chose, to rename them',
      })
      .finally(() => {
        creating = null;
      });
    await creating;
  };
  const offscreen = createOffscreenPdfClient({
    send: (message) => browser.runtime.sendMessage(message),
    ensure: ensureOffscreen,
  });
  const autoFix = createAutoFixBackground({
    local,
    session,
    searchDownload: async (id) => (await browser.downloads.search({ id }))[0],
    loadFolder: () => folders.load(),
    settings: async () => {
      const { settings } = await runtimeConfig();
      return { downloadFolder: settings.downloadFolder, useCrossref: settings.useCrossref };
    },
    naming: async () => {
      const config = await runtimeConfig();
      const maxChars = config.settings.maxFilenameLength;
      return {
        preset: config.presets.paper,
        maxFilenameLength: maxChars,
        limits: { maxChars, maxBytes: filenameByteLimit() },
      };
    },
    journal: createRenameJournal(),
    keepRuns: KEEP_RUNS,
    offerDownload: (job) => void defer(job).catch(() => undefined),
    resumeTask: (task, input, signal) =>
      runLlmTask(client, LLM_TASKS, { task, input, prefer: 'builtin' }, signal, 'auto'),
    canReadImage: async () => (await autoExternal()) || (await builtin.status()).capabilities.vision,
    pdf: {
      read: (name) => offscreen.read(name),
      render: (name) => offscreen.render(name),
      async release() {
        await offscreen.release();
        await browser.offscreen.closeDocument().catch(() => undefined);
      },
    },
    async runTask(task, input, signal) {
      const result = await runLlmTask(client, LLM_TASKS, { task, input }, signal, 'auto');
      if (
        !result.ok &&
        (result.reason === 'locked' || result.reason === 'no-permission') &&
        !signal?.aborted &&
        (await requestAccess(task === 'ocr-bib' ? 'scan' : 'pdf'))
      ) {
        return runLlmTask(client, LLM_TASKS, { task, input, prefer: 'external' }, signal, 'auto');
      }
      return result;
    },
    crossref: createCrossrefSession((doi, signal) => fetchCrossrefWork(doi, { signal })),
  });
  const availability = async (scan: boolean) =>
    (await globalLanguageModel()?.availability(scan ? imageInputs : {})) ?? 'unavailable';
  async function validPage(job: PageJob) {
    return (
      (await browser.tabs.get(job.tabId)).url === job.url &&
      !(await sites.skip({ url: job.url })) &&
      ((job.kind !== 'page' && job.kind !== 'rule') ||
        (isAutoExtractPage(job.url) && (await runtimeConfig()).settings.enabled.paper))
    );
  }
  const showRulePopup = createRulePopup({
    session,
    async current() {
      const win = await browser.windows.getLastFocused();
      if (!win.focused || win.id === undefined) return;
      const [tab] = await browser.tabs.query({ active: true, windowId: win.id });
      return tab;
    },
    enabled: async (url) =>
      (await sites.allowed(url)) && (await runtimeConfig()).settings.enabled.paper && !sites.disabled(url),
    open: async (windowId) => browser.action.openPopup({ windowId }),
  });
  browser.tabs.onActivated.addListener(showRulePopup);
  browser.windows.onFocusChanged.addListener(showRulePopup);
  const suggestRule = createRuleSuggestion({
    session,
    valid: validPage,
    show: showRulePopup,
    defer,
    async run(payload) {
      if (!(await llm.takeAutoSlot())) return { ok: false, reason: 'error' };
      return runLlmTask(client, LLM_TASKS, payload, undefined, 'auto', llm.takeAutoSlot);
    },
  });
  async function resumePage(job: PageJob) {
    if (job.kind === 'rule') return suggestRule(job.url, job.tabId, true);
    if (!(await validPage(job))) return;
    const tab = { id: job.tabId, url: job.url };
    const auto = job.kind === 'page';
    const hasEstimate = () => new Promise<boolean>((resolve) => paper.hasLlmEstimate(job.key, resolve));
    if (auto && (await hasEstimate())) return;
    const run = (payload: LlmRunPayload) =>
      runLlmTask(
        client,
        LLM_TASKS,
        { ...payload, prefer: 'builtin' },
        undefined,
        auto ? 'auto' : 'user',
        auto ? llm.takeAutoSlot : undefined,
      );
    const result = job.kind === 'learn' ? await learnSite(tab, run) : await estimateBib(tab, 'builtin', run);
    if (!(await validPage(job))) return;
    if (result.ok && 'fields' in result && job.key && !(await hasEstimate())) {
      await new Promise<boolean>((resolve) => paper.saveLlmEstimate(job.key, result.fields, resolve, 'builtin'));
    }
    if (!auto)
      await session.set({ ['builtinResult:' + job.kind + ':' + job.tabId]: { url: job.url, result, at: Date.now() } });
  }
  const resume = createModelResume({
    session,
    availability,
    async watch(active) {
      if (!active) await browser.alarms.clear(RESUME_ALARM);
      else if (!(await browser.alarms.get(RESUME_ALARM)))
        await browser.alarms.create(RESUME_ALARM, { periodInMinutes: 0.5 });
    },
    async run(job) {
      if (job.kind !== 'pdf') return resumePage(job);
      const [item] = await browser.downloads.search({ id: job.id });
      if (item && !(await sites.skip(item))) await autoFix.resume(job);
    },
  });
  async function defer(job: ResumeJob) {
    const scan = job.kind === 'pdf' && job.scan;
    const state = await availability(scan);
    if (state === 'unavailable') return;
    // 사용자가 내려받기를 시작하기 전에는 워커를 주기적으로 깨우지 않는다.
    await resume.add(job, state !== 'downloadable' || job.kind === 'estimate' || job.kind === 'learn');
    if (state === 'downloadable' && (job.kind === 'page' || job.kind === 'rule' || job.kind === 'pdf'))
      await offerDownload(async () => job.kind === 'pdf' || currentPage(job.url, job.tabId), scan);
  }
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RESUME_ALARM) void resume.check().catch(() => undefined);
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session') return;
    const signal = changes[RESUME_SIGNAL]?.newValue as { action: string; job?: ManualRequest } | undefined;
    if (!signal) return;
    const request = signal.job;
    const work =
      signal.action === 'cancel'
        ? resume.cancel()
        : request
          ? defer({
              kind: request.kind,
              url: request.url,
              tabId: request.tabId,
              key: paper.estimateKeyOf(request.target),
            })
          : resume.start();
    void work.catch(() => undefined);
  });

  const organizer = createDownloadOrganizer({
    library: () => folders.load(),
    inbox: () => inboxStore().load(),
    config: runtimeConfig,
    client,
    async identify(stage, report, config) {
      try {
        const read = await offscreen.read(stage, true);
        if (!read.ok) return null;
        const result = await resolveBib(read, {
          crossrefConsent: config.settings.useCrossref ? 'granted' : 'denied',
          crossref: (doi, signal) => fetchCrossrefWork(doi, { signal }),
          runTask: (task, input) =>
            runLlmTask(client, LLM_TASKS, { task, input, prefer: 'builtin' }, undefined, 'auto'),
          renderFirstPage: () => offscreen.render(stage, true),
        });
        if (result.status !== 'resolved' || !result.fields.titleMain) return null;
        return renderPaperFilename(
          { ...result.fields, documentType: report ? 'report' : 'paper', originalFilename: 'paper.pdf' },
          {
            preset: config.presets.paper,
            reportPreset: config.presets.report,
            maxFilenameLength: config.settings.maxFilenameLength,
          },
          null,
          { maxBytes: filenameByteLimit() },
        );
      } finally {
        await offscreen.release();
        await browser.offscreen.closeDocument().catch(() => undefined);
      }
    },
  });
  void organizer.resume().catch(() => undefined);
  startBackground(
    api,
    { paper, report, llm },
    {
      onChanged(delta) {
        void organizer.onChanged(delta);
        return autoFix.onChanged(delta);
      },
      skip: async (item) => item.byExtensionId !== browser.runtime.id && sites.skip(item),
      async route(item, suggestion) {
        if (item.byExtensionId === browser.runtime.id && item.url?.startsWith('data:text/plain,PaperRename-'))
          return (await probeSuggestion(item.url)) ?? suggestion;
        if (item.byExtensionId === browser.runtime.id && item.url?.startsWith('http')) {
          const key = await viewerKey(item.url);
          const pending = (await browser.storage.session.get(key))[key];
          const filename = viewerSuggestion(pending, item.mime);
          if (pending) await browser.storage.session.remove(key);
          return (await organizer.route(item, filename ?? suggestion)) ?? filename ?? suggestion;
        }
        return (await organizer.route(item, suggestion)) ?? autoFix.route(item, suggestion);
      },
    },
  );
  // 3.10(PLAN.md 9.4): 통합 설정이 없으면 옛 키에서 한 번 만든다. 끝나기 전의 다운로드는 런타임이 옛 키에서
  // 같은 규칙으로 읽으므로(core/config/runtime-settings) 기다리지 않는다. 실패하면 다음 시작에서 다시 한다.
  void migrateLegacySettings().catch(() => undefined);
  // 2.10(PLAN.md S8.3): 허용 사이트의 권한·콘텐츠 스크립트 등록을 맞춘다.
  startAllowedRegistration(browser as unknown as RegistrationApi);
  // 6.2(PLAN.md 12.1 결과): 브라우저를 다시 열었을 때 고른 폴더의 권한이 남았는지(방문할 때마다 허용) 적어 둔다.
  // runtime.onStartup은 명령줄로 올린 확장 등에서 오지 않아, 세션마다 워커가 처음 뜰 때 한 번 본다(세션 저장소는 브라우저를
  // 닫거나 확장을 다시 올리면 비워진다. 그때 이번 세션 권한은 이미 풀려 있다).
  startFolderChecks();
});
