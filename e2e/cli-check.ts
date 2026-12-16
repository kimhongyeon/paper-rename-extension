// 잘못된 선택 인자가 시나리오를 하나도 실행하지 않고 성공하는 일을 막는다.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cases: Array<{ script: string; args: string[]; message: string }> = [
  { script: 'run.ts', args: ['--only', 'no-such-scenario'], message: '일치하는 다운로드 시나리오가 없다' },
  { script: 'run.ts', args: ['--only'], message: '--only 다음에 값을 지정해야 한다' },
  { script: 'run.ts', args: ['--repeat'], message: '--repeat 다음에 값을 지정해야 한다' },
  { script: 'run.ts', args: ['--repeat', '0'], message: '--repeat에는 1 이상의 정수' },
  { script: 'run.ts', args: ['--repeat', '1.5'], message: '--repeat에는 1 이상의 정수' },
  { script: 'sites.ts', args: ['--only', 'no-such-site'], message: '일치하는 사이트가 없다' },
  { script: 'sites.ts', args: ['--only'], message: '--only 다음에 값을 지정해야 한다' },
  { script: 'eminwon.ts', args: ['--ext'], message: '--ext 다음에 빌드 폴더를 지정해야 한다' },
];

for (const test of cases) {
  const result = spawnSync(process.execPath, [path.join(import.meta.dirname, test.script), ...test.args], {
    encoding: 'utf8',
    timeout: 10_000,
  });
  const ok = result.status === 2 && result.stderr.includes(test.message);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${test.script} ${test.args.join(' ')}`);
  if (!ok) {
    console.error(result.error ?? `exit=${result.status}, stderr=${result.stderr}`);
    process.exitCode = 1;
  }
}

// 실행 파일이 없는 Chrome을 시작해도 시험 프로세스 자신과 부모 셸이 아닌 자식만 정리해야 한다.
// 별도 프로세스 그룹을 써서 kill(-0) 회귀가 생겨도 이 검사나 다른 작업에 영향을 주지 않는다.
const child = spawn(process.execPath, [path.join(import.meta.dirname, 'run.ts'), '--only', 'kci-same-tab'], {
  detached: true,
  stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, CHROME: path.join(import.meta.dirname, 'nonexistent-chrome'), E2E_PORT: '0' },
});
let stderr = '';
child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text));
const missingChrome = await new Promise<{ status: number | null; signal: string | null; error?: Error }>((resolve) => {
  const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
  child.once('error', (error) => {
    clearTimeout(timer);
    resolve({ status: null, signal: null, error });
  });
  child.once('close', (status, signal) => {
    clearTimeout(timer);
    resolve({ status, signal });
  });
});
const missingChromeOk = missingChrome.status === 1 && stderr.includes('ENOENT');
console.log(`${missingChromeOk ? 'PASS' : 'FAIL'}  실행 파일이 없는 Chrome은 안전하게 실패한다`);
if (!missingChromeOk) {
  console.error(missingChrome.error ?? `exit=${missingChrome.status}, signal=${missingChrome.signal}`);
  process.exitCode = 1;
}

// 포트 파일을 남긴 뒤 연결을 받지 않는 가짜 Chrome: launch 실패 시 살아 있는 자식과 프로필을 정리해야 한다.
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-launch-check-'));
const fakeChrome = path.join(fixtureDir, 'chrome');
const marker = path.join(fixtureDir, 'started.json');
fs.writeFileSync(
  fakeChrome,
  `#!/usr/bin/env node
const fs = require('node:fs');
const dir = process.argv.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
fs.writeFileSync(process.env.E2E_FAKE_CHROME_MARKER, JSON.stringify({pid: process.pid, dir}));
fs.writeFileSync(dir + '/DevToolsActivePort', '0\\n/devtools/browser/fake\\n');
setTimeout(() => {
  fs.writeFileSync(process.env.E2E_FAKE_CHROME_MARKER + '.expired', 'natural exit');
  process.exit(0);
}, 10000);
`,
  { mode: 0o755 },
);
const failingLaunch = spawn(process.execPath, [path.join(import.meta.dirname, 'eminwon.ts')], {
  detached: true,
  stdio: ['ignore', 'ignore', 'pipe'],
  env: { ...process.env, CHROME: fakeChrome, E2E_FAKE_CHROME_MARKER: marker },
});
let failureOutput = '';
failingLaunch.stderr.setEncoding('utf8').on('data', (text: string) => (failureOutput += text));
let timedOut = false;
const failureExit = await new Promise<{ status: number | null; signal: string | null }>((resolve) => {
  const timer = setTimeout(() => {
    timedOut = true;
    failingLaunch.kill('SIGKILL');
  }, 15_000);
  failingLaunch.once('error', () => {
    clearTimeout(timer);
    resolve({ status: null, signal: null });
  });
  failingLaunch.once('close', (status, signal) => {
    clearTimeout(timer);
    resolve({ status, signal });
  });
});
let cleaned = false;
try {
  const { pid, dir } = JSON.parse(fs.readFileSync(marker, 'utf8')) as { pid: number; dir: string };
  let alive = true;
  try {
    process.kill(pid, 0);
  } catch {
    alive = false;
  }
  cleaned = !alive && !fs.existsSync(dir);
} catch {
  // 가짜 Chrome이 시작되지 않았다면 정리 성공으로 세지 않는다.
}
// 가짜 Chrome의 자체 종료를 기다리지 않고 하네스가 즉시 정리했는지도 확인한다.
const expired = fs.existsSync(marker + '.expired');
const cleanupOk =
  !timedOut && !expired && failureExit.status === 1 && failureOutput.includes('Chrome debugging') && cleaned;
const noWorkerExt = path.join(fixtureDir, 'no-worker-extension');
fs.mkdirSync(noWorkerExt);
fs.writeFileSync(
  path.join(noWorkerExt, 'manifest.json'),
  JSON.stringify({ manifest_version: 3, name: 'E2E worker missing', version: '1.0.0' }),
);
const noWorker = spawnSync(process.execPath, [path.join(import.meta.dirname, 'eminwon.ts'), '--ext', noWorkerExt], {
  encoding: 'utf8',
  timeout: 30_000,
});
const noWorkerOk = noWorker.status === 1 && noWorker.stderr.includes('확장 서비스 워커 1개를 찾지 못했다');
fs.rmSync(fixtureDir, { recursive: true, force: true });
console.log(`${cleanupOk ? 'PASS' : 'FAIL'}  디버깅 연결 실패 후 Chrome과 시험 프로필이 정리된다`);
if (!cleanupOk) {
  console.error(
    `exit=${failureExit.status}, signal=${failureExit.signal}, timeout=${timedOut}, expired=${expired}, cleaned=${cleaned}`,
  );
  process.exitCode = 1;
}
console.log(`${noWorkerOk ? 'PASS' : 'FAIL'}  확장 서비스 워커가 없으면 시험을 시작하지 않는다`);
if (!noWorkerOk) {
  console.error(noWorker.error ?? `exit=${noWorker.status}, signal=${noWorker.signal}, stderr=${noWorker.stderr}`);
  process.exitCode = 1;
}
