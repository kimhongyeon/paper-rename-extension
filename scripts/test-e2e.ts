// 같은 HTTPS 포트를 쓰므로 순서대로 실행하고 첫 실패에서 멈춘다.
import { spawnSync } from 'node:child_process';

const suites = [
  ['e2e/cli-check.ts'],
  ['e2e/first-download.ts'],
  ['e2e/ui.ts'],
  ['e2e/run.ts'],
  ['e2e/run.ts', '--unallowed-only'],
  ['e2e/sites.ts'],
  ['e2e/sites.ts', '--no-allow'],
  ['e2e/eminwon.ts'],
  ['e2e/redirect.ts'],
];

for (const args of suites) {
  console.log('E2E', args.join(' '));
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
