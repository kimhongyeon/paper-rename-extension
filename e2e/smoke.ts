// node e2e/smoke.ts [--ext DIR]
// 7.6(PLAN.md 16.6): 운영 빌드(.output/chrome-mv3)를 새 프로필의 크로미움에 실제로 설치해 본다. 다른 e2e는 e2e 빌드
// (.output-e2e, WXT_E2E=1)만 올리고, check:warnings는 manifest만 넘길 뿐 설치하지 않는다. 그래서 운영 빌드에만 있는 문제
// (e2e 플래그에 따라 달라지는 코드)를 잡는다. check:zip이 zip과 이 폴더가 바이트까지 같음을 보이므로 zip을 설치한 것과 같다.
// 본다: 설치 직후 서비스 워커가 돌고, 워커를 껐다 깨울 때 시작 코드에서 예외·console.error가 없고, 팝업·설정 화면이
// 그려지며 오류가 없다. pnpm build 뒤에 돈다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, sleep, type Browser, type Json } from './harness.ts';

const argv = process.argv.slice(2);
const arg = (k: string, d: string): string => {
  const i = argv.indexOf(k);
  return i >= 0 ? (argv[i + 1] ?? d) : d;
};
const EXT = path.resolve(arg('--ext', path.join(import.meta.dirname, '../.output/chrome-mv3')));
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}

/** 한 세션의 예외와 console.error를 모은다 */
function collectErrors(b: Browser, sessionId: () => string | undefined) {
  const errors: string[] = [];
  b.cdp.on((msg: Json) => {
    if (!msg.sessionId || msg.sessionId !== sessionId()) return;
    if (msg.method === 'Runtime.exceptionThrown')
      errors.push('예외: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')
      errors.push('console.error: ' + msg.params.args.map((a: Json) => a.value ?? a.description).join(' '));
  });
  return errors;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-smoke-'));
  const failures: string[] = [];
  const check = (ok: unknown, message: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
    if (!ok) failures.push(message);
  };
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  const e2eHosts = (
    JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../scripts/e2e-only-hosts.json'), 'utf8')) as string[]
  ).filter((host) => JSON.stringify(manifest).includes(host));
  check(e2eHosts.length === 0, `운영 빌드다(e2e 전용 호스트가 없다) ${JSON.stringify(e2eHosts)}`);
  const b = await launch({ extensions: [EXT], downloadDir: dir });
  try {
    let worker;
    for (let i = 0; i < 50 && !worker; i++) {
      worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (!worker) await sleep(100);
    }
    check(worker, '설치 뒤 서비스 워커가 돈다');
    if (!worker) throw new Error('확장 서비스 워커를 찾지 못했다');
    const extId = worker.url.split('/')[2];
    const info = await b.evalIn(
      worker.targetId,
      `(async () => ({ version: chrome.runtime.getManifest().version,
        scripts: (await chrome.scripting.getRegisteredContentScripts()).length }))()`,
    );
    check(info.version === manifest.version, `워커가 읽은 버전 ${info.version}`);
    check(info.scripts === 0, `새 프로필에는 허용한 사이트가 없어 등록한 콘텐츠 스크립트가 없다 (${info.scripts})`);

    // 워커를 끄고, 다시 뜰 때 처음부터 붙어 시작 코드의 오류를 본다(새로 붙는 대상은 디버거를 기다리게 하고 붙은 뒤 풀어 준다).
    check(await b.stopWorkers(), '서비스 워커를 껐다');
    let workerSession: string | undefined;
    const workerErrors = collectErrors(b, () => workerSession);
    b.cdp.on((msg: Json) => {
      if (msg.method !== 'Target.attachedToTarget') return;
      const { sessionId, targetInfo } = msg.params;
      void (async () => {
        if (targetInfo.type === 'service_worker' && targetInfo.url.startsWith(`chrome-extension://${extId}/`)) {
          workerSession = sessionId;
          await b.cdp.send('Runtime.enable', {}, sessionId).catch(() => {});
        }
        await b.cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
      })();
    });
    await b.cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });

    const pages: [string, string][] = [
      ['팝업', 'popup.html'],
      ['설정 화면', 'options.html'],
    ];
    for (const [label, file] of pages) {
      const page = await b.newPage('about:blank');
      const errors = collectErrors(b, () => page.sessionId);
      await b.goto(page, `chrome-extension://${extId}/${file}`);
      await sleep(1500);
      const tabs = await b.evalPage(page, `document.querySelectorAll('[role=tab]').length`);
      check(tabs > 0, `${label}이 그려진다 (탭 ${tabs}개)`);
      check(errors.length === 0, `${label}에 예외·콘솔 오류가 없다 ${JSON.stringify(errors)}`);
      await b.closePage(page);
    }
    check(workerSession, '다시 뜬 서비스 워커에 처음부터 붙었다');
    await sleep(500);
    check(workerErrors.length === 0, `서비스 워커 시작에 예외·콘솔 오류가 없다 ${JSON.stringify(workerErrors)}`);
  } catch (error) {
    check(false, `스모크: ${(error as Error).message}`);
  }
  await b.close();
  fs.rmSync(dir, { recursive: true, force: true });
  if (failures.length) {
    console.error(`\nFAIL: 설치 확인 ${failures.length}건 실패`);
    process.exit(1);
  }
  console.log('\nPASS: 설치 확인 0건 실패');
}

main();
