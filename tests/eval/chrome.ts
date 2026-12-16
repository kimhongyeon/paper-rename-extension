// 평가용 크롬 실행(PLAN.md 11.5, 5.3). 일반 크롬을 **별도 시험용 프로필**로 띄우고, CDP Extensions.loadUnpacked로 빌드를 올린다
// (일반 크롬은 --load-extension을 막는다). 사용자의 크롬 프로필 폴더는 쓰지 않는다.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- CDP 응답 모양을 다 적지 않는다
type Json = any;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 사용자의 실제 크롬 프로필 폴더(쓰면 안 된다) */
const USER_PROFILE_ROOTS = [
  path.join(os.homedir(), 'Library/Application Support/Google/Chrome'),
  path.join(os.homedir(), '.config/google-chrome'),
  path.join(os.homedir(), 'AppData/Local/Google/Chrome/User Data'),
];

export function assertTestProfile(profile: string | undefined): string {
  if (!profile) throw new Error('EVAL_PROFILE(시험용 크롬 프로필 폴더)을 지정한다. 기본값은 없다.');
  const resolved = path.resolve(profile);
  if (USER_PROFILE_ROOTS.some((root) => resolved === root || resolved.startsWith(`${root}${path.sep}`)))
    throw new Error(`사용자의 크롬 프로필 폴더는 쓰지 않는다: ${resolved}`);
  return resolved;
}

export interface EvalChrome {
  version: string;
  /** 옵션 페이지에서 식을 돌린다 */
  evaluate(expression: string): Promise<Json>;
  close(): void;
}

export async function launchEvalChrome(chromePath: string, profile: string, extensionDir: string): Promise<EvalChrome> {
  fs.mkdirSync(profile, { recursive: true });
  const port = 9600 + Math.floor(Math.random() * 300);
  const proc: ChildProcess = spawn(
    chromePath,
    [
      '--no-first-run',
      '--no-default-browser-check',
      '--enable-unsafe-extension-debugging',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { detached: true, stdio: 'ignore' },
  );
  let version: Json;
  for (let i = 0; i < 100 && !version; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {
      await sleep(150);
    }
  }
  if (!version) throw new Error('크롬이 뜨지 않았다');
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));
  let id = 0;
  const pending = new Map<number, (value: Json) => void>();
  const scripts = new Map<string, string>();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.method === 'Debugger.scriptParsed') scripts.set(msg.params.url, msg.params.scriptId);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)!(msg);
      pending.delete(msg.id);
    }
  });
  const send = (method: string, params: object = {}, sessionId?: string, timeoutMs = 30_000): Promise<Json> =>
    new Promise((resolve, reject) => {
      const next = ++id;
      const timer = setTimeout(() => {
        pending.delete(next);
        reject(new Error(`CDP ${method} 응답 없음(${timeoutMs}ms)`));
      }, timeoutMs);
      pending.set(next, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      ws.send(JSON.stringify({ id: next, method, params, sessionId }));
    });
  const loaded = await send('Extensions.loadUnpacked', { path: path.resolve(extensionDir) });
  const extId = loaded.result?.id;
  if (!extId) throw new Error(`확장을 올리지 못했다: ${JSON.stringify(loaded).slice(0, 300)}`);
  const openOptions = async () => {
    const { targetId } = (await send('Target.createTarget', { url: `chrome-extension://${extId}/options.html` }))
      .result;
    const session = (await send('Target.attachToTarget', { targetId, flatten: true })).result.sessionId as string;
    await sleep(2000);
    return session;
  };
  // Chrome 158에서는 runtime.reload() 후 확장 페이지에서 runtime이 사라질 수 있다.
  // 이전 워커가 남아 있는 경우 아래에서 실행 중인 스크립트와 빌드 결과를 대조한다.
  let sessionId = await openOptions();
  for (let attempt = 0; ; attempt++) {
    const probe = await send(
      'Runtime.evaluate',
      { expression: 'typeof chrome !== "undefined" && typeof chrome.runtime?.sendMessage', returnByValue: true },
      sessionId,
      5_000,
    ).catch(() => undefined);
    if (probe?.result?.result?.value === 'function') break;
    if (attempt >= 3) {
      proc.kill();
      throw new Error('평가용 확장의 메시지 API가 준비되지 않았다.');
    }
    sessionId = await openOptions();
  }
  // 같은 경로를 다시 올려도 이전 빌드의 서비스 워커가 사용되는 경우가 있다.
  const workerUrl = `chrome-extension://${extId}/background.js`;
  const targets = await send('Target.getTargets');
  const worker = targets.result.targetInfos.find((target: Json) => target.url === workerUrl);
  if (worker) {
    const attached = await send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
    const workerSession = attached.result.sessionId;
    await send('Debugger.enable', {}, workerSession);
    const scriptId = scripts.get(workerUrl);
    const source = scriptId && (await send('Debugger.getScriptSource', { scriptId }, workerSession));
    await send('Target.detachFromTarget', { sessionId: workerSession });
    if (source?.result?.scriptSource !== fs.readFileSync(path.join(extensionDir, 'background.js'), 'utf8')) {
      proc.kill();
      throw new Error('평가용 워커와 빌드가 다릅니다. 새 시험 프로필에서 실행하세요.');
    }
  }
  return {
    version: version.Browser,
    async evaluate(expression) {
      const r = await send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
        180_000,
      );
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      return r.result?.result?.value;
    },
    close() {
      try {
        process.kill(-(proc.pid ?? 0), 'SIGTERM');
      } catch {
        /* 이미 끝났다 */
      }
    },
  };
}
