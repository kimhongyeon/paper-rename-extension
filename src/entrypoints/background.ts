import '../core/config/zod-jitless';
import { defineBackground } from '#imports';
import { viewerKey, viewerSuggestion } from '../core/download/viewer-pdf';
import { browser } from 'wxt/browser';
import { startSiteControls } from '../core/background/site-badge';
import { createActionState, startBackground, type ExtensionApi } from '../core/background/start';
import { createPaperBackground } from '../core/background/paper-background';
import { createReportBackground } from '../core/background/report-background';
import { startAllowedRegistration, type RegistrationApi } from '../core/sites/allowed-registration';
import { migrateLegacySettings } from '../core/config/migrate-legacy';
import { ACCESS_PORT, createAutoAccess, createDownloadOffer, type AccessTask } from '../core/background/auto-access';
import { createLlmBackground } from '../core/background/llm-background';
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
import { recordStartupAccessOnce } from '../core/library/startup-access';
import { createAutoFixBackground } from '../core/background/auto-fix-background';
import { createOffscreenPdfClient, OFFSCREEN_PATH } from '../core/library/offscreen-pdf';
import { createRenameJournal, KEEP_RUNS } from '../core/library/rename-journal';
import { loadRuntimeConfig, type RuntimeConfig } from '../core/config/runtime-settings';
import { runLlmTask } from '../core/llm/run-task';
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
    offerDownload: (url, id) => void offerDownload(() => currentPage(url, id)),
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
    offerDownload: (scan) =>
      void offerDownload(
        async () => !scan || (await globalLanguageModel()?.availability(imageInputs)) === 'downloadable',
        scan,
      ),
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
  startBackground(
    api,
    { paper, report, llm },
    {
      ...autoFix,
      skip: async (item) => item.byExtensionId !== browser.runtime.id && sites.skip(item),
      async route(item, suggestion) {
        if (item.byExtensionId === browser.runtime.id && item.url?.startsWith('http')) {
          const key = await viewerKey(item.url);
          const pending = (await browser.storage.session.get(key))[key];
          const filename = viewerSuggestion(pending, item.mime);
          if (pending) await browser.storage.session.remove(key);
          return filename ?? suggestion;
        }
        return autoFix.route(item, suggestion);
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
  void recordStartupAccessOnce(createFolderStore(), local, session).catch(() => undefined);
});
