// 원본: legacy-paper/tools/e2e/harness.js. 바뀐 점: 크로미움 경로 찾기, 프로세스 그룹째 정리(B15).
// Minimal CDP harness: real Chromium, an unpacked extension, and real downloads.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import type { ChildProcess } from 'node:child_process';

/** CDP 응답·페이지에서 돌린 식의 값. 프로토콜 모양을 다 적지 않는다(4.14b). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 위 이유. CDP 경계에서만 쓴다.
export type Json = any;
/** 연 페이지(대상과 세션) */
export interface Page {
  targetId: string;
  sessionId: string;
}
interface LiveEntry {
  proc: ChildProcess;
  userDir: string;
}
interface TargetInfo {
  targetId: string;
  type: string;
  url: string;
}

// 크로미움 실행 파일. CHROME 환경 변수가 우선이고, 없으면 Playwright가 내려받은 크로미움을 찾는다.
// 정식 Google Chrome 137 이상은 --load-extension을 막으므로 Chromium(Chrome for Testing)을 쓴다.
function findChrome(): string {
  if (process.env.CHROME) return process.env.CHROME;
  const pinned = chromium.executablePath();
  if (fs.existsSync(pinned)) return pinned;
  const roots = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
    '/opt/pw-browsers',
  ];
  const relatives = [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
    'chrome-linux64/chrome',
    'chrome-linux/chrome',
  ];
  for (const root of roots) {
    let dirs: string[];
    try {
      dirs = fs
        .readdirSync(root)
        .filter((d) => /^chromium-\d+$/.test(d))
        .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    } catch (_e) {
      continue;
    }
    for (const dir of dirs)
      for (const rel of relatives) {
        const candidate = path.join(root, dir, rel);
        if (fs.existsSync(candidate)) return candidate;
      }
  }
  throw new Error('크로미움을 찾지 못했다. CHROME=<크로미움 경로>로 지정하거나 `pnpm install:chrome`으로 설치한다.');
}
const CHROME = findChrome();

// 실행 중인 브라우저를 모두 기억해 두었다가, 정상 종료·예외·Ctrl+C 어느 경우에도 정리한다(PLAN.md B15).
// 원본은 메인 프로세스만 죽여 렌더러·GPU 하위 프로세스가 남았다. 프로세스 그룹째 죽인다.
const live = new Set<LiveEntry>();
function killBrowser(proc: ChildProcess, userDir: string) {
  try {
    // spawn 실패 시 pid가 없다. kill(-0)은 현재 프로세스 그룹 전체를 죽인다.
    if (proc.pid && proc.pid > 0) process.kill(-proc.pid, 'SIGKILL');
  } catch (_e) {
    try {
      proc.kill('SIGKILL');
    } catch (_e2) {
      /* 이미 끝났다 */
    }
  }
  try {
    fs.rmSync(userDir, { recursive: true, force: true });
  } catch (_e) {
    /* 지울 수 없으면 남겨 둔다 */
  }
}
function cleanupAll() {
  for (const entry of live) killBrowser(entry.proc, entry.userDir);
  live.clear();
}
process.on('exit', cleanupAll);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    cleanupAll();
    process.exit(130);
  });
process.on('uncaughtException', (error) => {
  cleanupAll();
  console.error(error);
  process.exit(1);
});
const PORT = Number(process.env.E2E_PORT || 8443);
const HOSTS = [
  '*.kci.go.kr',
  '*.riss.kr',
  '*.openlib.uos.ac.kr',
  'journal.example.org',
  '*.nrich.go.kr',
  '*.heritage.go.kr',
  'www.example-blog.com',
  '*.dbpia.co.kr',
  'libproxy.univ.ac.kr',
  'lib.opaque-univ.ac.kr',
  'scholar.google.co.kr',
  'viewer.publisher.example',
  'viewer.unlisted.example',
  'cdn.files.example',
  'www.researchgate.net',
  'www.academia.edu',
  'independent.academia.edu',
  'cdn.academia-files.example',
  'heripo.app',
];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Chrome은 압축 해제된 확장의 실제 경로(또는 manifest의 공개 키) 해시로 ID를 만든다.
function extensionIdForPath(extensionPath: string): string {
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionPath, 'manifest.json'), 'utf8')) as { key?: string };
  const source = manifest.key ? Buffer.from(manifest.key, 'base64') : fs.realpathSync(extensionPath);
  return createHash('sha256')
    .update(source)
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
}

class CDP {
  ws: WebSocket;
  id: number;
  pending: Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>;
  listeners: ((msg: Json) => void)[];
  constructor(ws: WebSocket) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id)!;
        clearTimeout(timer);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) this.listeners.forEach((l) => l(msg));
    });
    ws.addEventListener('close', () => this.rejectPending());
  }
  static async connect(url: string) {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Chrome debugging connection timed out'));
      }, 10000);
      const done = (error?: Error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      ws.addEventListener('open', () => done(), { once: true });
      ws.addEventListener('error', () => done(new Error('Chrome debugging connection failed')), { once: true });
      ws.addEventListener('close', () => done(new Error('Chrome debugging connection closed')), { once: true });
    });
    return new CDP(ws);
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<Json> {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise<Json>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timeout ${method}`));
        }
      }, 20000);
      this.pending.set(id, { resolve, reject, timer });
    });
  }
  on(fn: (msg: Json) => void) {
    this.listeners.push(fn);
  }
  private rejectPending() {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('Chrome debugging connection closed'));
    }
    this.pending.clear();
  }
  close() {
    this.rejectPending();
    try {
      this.ws.close();
    } catch (_e) {
      /* 이미 닫혔다 */
    }
  }
}

// 4.12: 확장 화면 언어는 브라우저 언어를 따른다. 기존 시나리오는 한국어 화면을 보므로 기본 ko로 띄운다(lang으로 바꾼다).
interface LaunchOptions {
  extensions: string[];
  downloadDir: string;
  hostRules?: string;
  lang?: string;
  allowAutomaticDownloads?: boolean;
}
async function launch({
  extensions,
  downloadDir,
  hostRules,
  lang = 'ko',
  allowAutomaticDownloads = false,
}: LaunchOptions): Promise<Browser> {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-profile-'));
  fs.mkdirSync(path.join(userDir, 'Default'), { recursive: true });
  fs.writeFileSync(
    path.join(userDir, 'Default', 'Preferences'),
    JSON.stringify({
      download: { default_directory: downloadDir, prompt_for_download: false, directory_upgrade: true },
      intl: { accept_languages: lang, selected_languages: lang },
      savefile: { default_directory: downloadDir },
      ...(allowAutomaticDownloads ? { profile: { default_content_setting_values: { automatic_downloads: 1 } } } : {}),
    }),
  );
  const args = [
    '--headless=new',
    `--lang=${lang}`,
    '--no-sandbox',
    '--ignore-certificate-errors',
    '--no-proxy-server',
    '--no-first-run',
    '--no-default-browser-check',
    // macOS의 시스템 키체인 승인 대화상자가 헤드리스 시험의 첫 요청을 막지 않게 한다.
    ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    // Chrome이 빈 포트를 고르고 이 프로필에 기록한다. 고정 범위에서 임의로 고르면 다른 Chrome에 붙을 수 있다.
    '--remote-debugging-port=0',
    `--user-data-dir=${userDir}`,
    ...(extensions.length
      ? [`--disable-extensions-except=${extensions.join(',')}`, `--load-extension=${extensions.join(',')}`]
      : []),
    `--host-resolver-rules=${hostRules || HOSTS.map((h) => `MAP ${h} 127.0.0.1:${PORT}`).join(', ')}`,
    '--disable-features=HttpsUpgrades,HttpsFirstModeV2ForEngagedSites,HttpsFirstBalancedMode',
    // macOS의 크롬은 --lang를 보지 않고 AppleLanguages(앱 기본값)를 본다. 명령줄 인자로 그 값을 준다. 헤드리스는 시작 대상을
    // 하나만 받는데 "(ko)"가 대상으로 읽히므로 about:blank 대신 그것 하나만 둔다.
    ...(process.platform === 'darwin' ? ['-AppleLanguages', `(${lang})`] : ['about:blank']),
  ];
  const proc = spawn(CHROME, args, {
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: Object.assign({}, process.env, { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', LANGUAGE: lang }),
  });
  const entry: LiveEntry = { proc, userDir };
  live.add(entry);
  let stderr = '';
  let spawnError: Error | undefined;
  proc.on('error', (error) => {
    spawnError = error;
  });
  proc.stderr.on('data', (d: Buffer) => {
    stderr += d;
  });
  let cdp: CDP | undefined;
  try {
    let debuggerUrl = '';
    for (let i = 0; i < 100; i++) {
      try {
        const [port, socket] = fs.readFileSync(path.join(userDir, 'DevToolsActivePort'), 'utf8').trim().split('\n');
        if (/^\d+$/.test(port ?? '') && /^\/devtools\/browser\/[\w-]+$/.test(socket ?? '')) {
          debuggerUrl = `ws://127.0.0.1:${port}${socket}`;
          break;
        }
      } catch (_e) {
        // Chrome이 아직 포트 파일을 만들지 않았다.
      }
      if (spawnError) throw spawnError;
      if (proc.exitCode !== null || proc.signalCode !== null) break;
      await sleep(100);
    }
    if (spawnError) throw spawnError;
    if (!debuggerUrl) throw new Error('chrome failed to start\n' + stderr.slice(-2000));
    cdp = await CDP.connect(debuggerUrl);
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    const b = new Browser(cdp, proc, userDir, downloadDir, entry, extensions.map(extensionIdForPath));
    if (extensions.length) {
      const workers = await b.waitForWorkers();
      if (workers.length < extensions.length) {
        throw new Error(`확장 서비스 워커 ${extensions.length}개를 찾지 못했다`);
      }
      // 설치 직후 서비스 워커의 리스너 등록을 마친 다음 시험 페이지를 연다.
      for (const worker of workers) await b.evalIn(worker.targetId, 'chrome.runtime.id');
    }
    return b;
  } catch (error) {
    cdp?.close();
    live.delete(entry);
    killBrowser(proc, userDir);
    throw error;
  }
}

class Browser {
  cdp: CDP;
  proc: ChildProcess;
  userDir: string;
  downloadDir: string;
  entry: LiveEntry;
  readonly extensionIds: string[];
  constructor(
    cdp: CDP,
    proc: ChildProcess,
    userDir: string,
    downloadDir: string,
    entry: LiveEntry,
    extensionIds: string[],
  ) {
    this.cdp = cdp;
    this.proc = proc;
    this.userDir = userDir;
    this.downloadDir = downloadDir;
    this.entry = entry;
    this.extensionIds = extensionIds;
  }
  async targets(): Promise<TargetInfo[]> {
    // Chrome 내장 확장도 background.js를 쓴다. 시험 대상 외의 워커에는 접근하지 않는다.
    const targets: TargetInfo[] = (await this.cdp.send('Target.getTargets')).targetInfos;
    return targets.filter(
      (t) =>
        t.type !== 'service_worker' || this.extensionIds.some((id) => t.url.startsWith(`chrome-extension://${id}/`)),
    );
  }
  async waitForWorkers() {
    for (let i = 0; i < 50; i++) {
      const sw = (await this.targets()).filter((t) => t.type === 'service_worker');
      if (this.extensionIds.every((id) => sw.some((worker) => worker.url.startsWith(`chrome-extension://${id}/`)))) {
        return sw;
      }
      await sleep(100);
    }
    return [];
  }
  async extensionId(manifestNameFragment: string) {
    // Evaluate chrome.runtime.getManifest() in each worker.
    for (const t of (await this.targets()).filter((t) => t.type === 'service_worker')) {
      let r: Json = '';
      try {
        r = await this.evalIn(t.targetId, 'chrome.runtime.getManifest().name');
      } catch (_e) {
        /* 이 워커는 건너뛴다 */
      }
      if (String(r).includes(manifestNameFragment)) return t.url.split('/')[2];
    }
    return null;
  }
  async attach(targetId: string): Promise<string> {
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    return sessionId;
  }
  async evalIn(targetId: string, expression: string): Promise<Json> {
    const s = await this.attach(targetId);
    try {
      await this.cdp.send('Runtime.enable', {}, s).catch(() => {});
      for (let i = 0; i < 30; i++) {
        const probe = await this.cdp
          .send(
            'Runtime.evaluate',
            {
              expression: "typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.id",
              returnByValue: true,
            },
            s,
          )
          .catch(() => null);
        if (probe && probe.result && probe.result.value === true) break;
        await sleep(100);
      }
      const r = await this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, s);
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
      return r.result.value;
    } finally {
      await this.cdp.send('Target.detachFromTarget', { sessionId: s }).catch(() => {});
    }
  }
  async workerTarget(extId: string) {
    return (await this.targets()).find(
      (t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`),
    );
  }
  // Evaluate inside an extension context. If the worker is asleep, wake it by opening an extension page.
  async evalExt(extId: string, expression: string): Promise<Json> {
    const t = await this.workerTarget(extId);
    if (!t) {
      const page = await this.newPage(`chrome-extension://${extId}/manifest.json`);
      await sleep(300);
      const r = await this.evalPage(page, expression);
      await this.closePage(page);
      return r;
    }
    return this.evalIn(t.targetId, expression);
  }
  async stopWorkers() {
    for (const t of (await this.targets()).filter((t) => t.type === 'service_worker')) {
      await this.cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    }
    for (let i = 0; i < 50; i++) {
      if (!(await this.targets()).some((t) => t.type === 'service_worker')) return true;
      await sleep(100);
    }
    return false;
  }
  async newPage(url: string): Promise<Page> {
    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
    const sessionId = await this.attach(targetId);
    await this.cdp.send('Page.enable', {}, sessionId);
    await this.cdp.send('Runtime.enable', {}, sessionId);
    const p: Page = { targetId, sessionId };
    if (url !== 'about:blank') await this.goto(p, url);
    return p;
  }
  async goto(p: Page, url: string) {
    await this.cdp.send('Page.navigate', { url }, p.sessionId);
    // 다운로드로 끝나는 이동은 문서가 바뀌지 않는다. 문서 준비 상태를 직접 확인한다.
    const target = url.split('#')[0];
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      const state = await this.cdp
        .send(
          'Runtime.evaluate',
          { expression: '[document.readyState, location.href]', returnByValue: true },
          p.sessionId,
        )
        .catch(() => null);
      const value = state && state.result && state.result.value;
      if (value && value[0] === 'complete' && (value[1] === target || i > 30)) return;
    }
  }
  async evalPage(p: Page, expression: string): Promise<Json> {
    const r = await this.cdp.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      p.sessionId,
    );
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result.value;
  }
  async click(p: Page, selector: string) {
    const box = await this.evalPage(
      p,
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; })()`,
    );
    if (!box) throw new Error(`no element ${selector}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.cdp.send(
        'Input.dispatchMouseEvent',
        { type, x: box.x, y: box.y, button: 'left', clickCount: 1 },
        p.sessionId,
      );
    }
  }
  async closePage(p: Page) {
    await this.cdp.send('Target.closeTarget', { targetId: p.targetId }).catch(() => {});
  }
  async pageTargets() {
    return (await this.targets()).filter((t) => t.type === 'page');
  }
  async close() {
    this.cdp.close();
    live.delete(this.entry);
    killBrowser(this.proc, this.userDir);
    await sleep(200);
  }
}

// 테스트용 자체 서명 인증서(없으면 만든다). 크로미움은 --ignore-certificate-errors로 띄운다.
function tlsOptions() {
  const key = path.join(import.meta.dirname, '.key.pem'),
    cert = path.join(import.meta.dirname, '.cert.pem');
  if (!fs.existsSync(key) || !fs.existsSync(cert)) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        key,
        '-out',
        cert,
        '-days',
        '30',
        '-subj',
        '/CN=localhost',
      ],
      { stdio: 'ignore' },
    );
  }
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

// 테스트용 가짜 학교 프록시·출판사를 "사용자가 허용한 사이트"로 넣는다(PLAN.md S1, S8.5).
// 실제 사용자는 팝업의 허용 버튼으로 넣는다. e2e 빌드는 이 호스트의 권한을 미리 갖고 있어(wxt.config.ts),
// 목록을 넣으면 백그라운드가 실제 등록 경로로 콘텐츠 스크립트를 등록한다. --no-allow로 실행하면 넣지 않는다.
// 넣지 않는 가짜 호스트: www.example-blog.com(관련 없는 사이트), cdn.files.example(파일 서버),
// viewer.publisher.example(뷰어를 허용한 경우를 보는 시나리오만 넣는다), viewer.unlisted.example(e2e 빌드도 권한이
// 없는 뷰어. 운영처럼 탭 주소가 보이지 않는 상태에서 부모 탭의 서지로 이름을 정하는지 본다, 2.10b).
const E2E_ALLOWED_SITES = [
  { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
  { origin: 'https://libproxy.univ.ac.kr', kind: 'proxy' },
  { origin: 'https://lib.opaque-univ.ac.kr', kind: 'proxy' },
  { origin: 'https://journal.example.org', kind: 'site' },
];
async function seedAllowedSites(b: Browser, sites: { origin: string; kind: string }[] = E2E_ALLOWED_SITES) {
  // 브라우저를 막 띄운 직후에는 서비스 워커 대상이 아직 안 보일 수 있다. 잠깐 기다리며 다시 찾는다.
  let worker: TargetInfo | undefined;
  for (let i = 0; i < 30 && !worker; i++) {
    worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
    if (!worker) await sleep(100);
  }
  if (!worker) throw new Error('허용 목록을 넣을 서비스 워커가 없다');
  await b.evalIn(
    worker.targetId,
    `chrome.storage.sync.set({ allowedSites: ${JSON.stringify(sites)} }).then(() => true)`,
  );
  // 등록된 스크립트는 그 뒤에 여는 페이지에만 들어간다. 모두 등록될 때까지 기다린다.
  for (let i = 0; i < 50; i++) {
    const count = await b.evalIn(
      worker.targetId,
      `chrome.scripting.getRegisteredContentScripts().then((s) => s.filter((x) => x.id.startsWith('allowed-site:')).length)`,
    );
    if (count === sites.length) return;
    await sleep(100);
  }
  throw new Error('허용 사이트의 콘텐츠 스크립트가 등록되지 않았다');
}

export { launch, sleep, tlsOptions, PORT, seedAllowedSites, E2E_ALLOWED_SITES };
export type { Browser };
