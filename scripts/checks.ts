import { testHostsIn } from '../e2e/build.ts';

export function check(ok: unknown, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) process.exitCode = 1;
}

export function checkManifest(manifest: object) {
  check(!('key' in manifest), 'manifest에 key가 없다');
  const hosts = testHostsIn(JSON.stringify(manifest));
  check(!hosts.length, `manifest에 시험용 호스트가 없다 ${hosts.join(', ')}`);
}
