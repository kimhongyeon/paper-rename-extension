// 잘못된 선택 인자가 시나리오를 하나도 실행하지 않고 성공하는 일을 막는다.
import { spawn, spawnSync } from 'node:child_process';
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
