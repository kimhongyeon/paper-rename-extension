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
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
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
  // 같은 경로를 전에 올린 프로필이면 옛 코드가 남아 있을 수 있다. 한 번 다시 읽혀 지금 빌드로 돌게 한다.
  const first = await openOptions();
  await send('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, first, 5_000).catch(() => undefined);
  await sleep(1500);
  // 새 빌드를 처음 올린 프로필에서는 다시 읽힌 직후 옵션 페이지에 chrome.runtime이 아직 없을 때가 있었다(5.6). 생길 때까지 다시 연다.
  let sessionId = await openOptions();
  for (let attempt = 0; attempt < 3; attempt++) {
    const probe = await send(
      'Runtime.evaluate',
      { expression: 'typeof chrome !== "undefined" && typeof chrome.runtime?.sendMessage', returnByValue: true },
      sessionId,
      5_000,
    ).catch(() => undefined);
    if (probe?.result?.result?.value === 'function') break;
    await sleep(2000);
    sessionId = await openOptions();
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
