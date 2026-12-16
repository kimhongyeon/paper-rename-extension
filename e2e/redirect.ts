// node e2e/redirect.ts [--ext DIR]
// 5.9(PLAN.md 11.7): 외부 제공자 요청이 리다이렉트를 따라가지 않는지 실제 크로미움에서 본다. 가짜 fetch로는 알 수 없다.
// 호환 서버(journal.example.org)가 302로 다른 출처(lib.opaque-univ.ac.kr)를 가리키면, 두 번째 출처는 아무 요청도 받지 않아야
// 한다(받으면 x-api-key·Authorization 같은 헤더가 따라갔을 수 있다). 연결 시험은 실패(error)로 끝나야 한다.
// 두 호스트는 e2e 빌드의 필수 호스트 권한에 있어 허용 창 없이 돈다. 실제 제공자(OpenAI·Anthropic·Google)는 부르지 않는다.
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { launch, sleep, tlsOptions } from './harness.ts';

const argv = process.argv.slice(2);
const EXT = path.resolve(
  argv[argv.indexOf('--ext') + 1] && argv.includes('--ext')
    ? (argv[argv.indexOf('--ext') + 1] as string)
    : path.join(import.meta.dirname, '../.output-e2e/chrome-mv3'),
);
let port = 0;
const KEY = 'sk-REDIRECT-PROBE-0000000000001';

async function main() {
  const seen: Array<{ host: string; path: string; headers: string[] }> = [];
  const server = https.createServer(tlsOptions(), (req, res) => {
    const host = String(req.headers.host || '').split(':')[0] as string;
    seen.push({ host, path: req.url || '', headers: Object.keys(req.headers) });
    // CORS 사전 요청이 와도 막지 않는다(막히면 리다이렉트까지 가지 않아 시험이 되지 않는다)
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    if (host === 'journal.example.org')
      return res.writeHead(302, { ...cors, location: `https://lib.opaque-univ.ac.kr:${port}/collect` }).end();
    res.writeHead(200, { ...cors, 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('시험 서버 포트를 찾을 수 없다');
  port = address.port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-redirect-'));
  const b = await launch({
    extensions: [EXT],
    downloadDir: dir,
    hostRules: `MAP journal.example.org 127.0.0.1:${port}, MAP lib.opaque-univ.ac.kr 127.0.0.1:${port}`,
  });
  const failures: string[] = [];
  const check = (ok: unknown, message: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
    if (!ok) failures.push(message);
  };
  try {
    let worker;
    for (let i = 0; i < 30 && !worker; i++) {
      worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (!worker) await sleep(100);
    }
    if (!worker) throw new Error('확장 서비스 워커를 찾지 못했다');
    const extId = worker.url.split('/')[2];
    const page = await b.newPage('about:blank');
    await b.goto(page, `chrome-extension://${extId}/options.html`);
    for (let i = 0; i < 50; i++) {
      if (await b.evalPage(page, "typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.runtime.sendMessage"))
        break;
      await sleep(200);
    }
    const ask = (message: object) => b.evalPage(page, `chrome.runtime.sendMessage(${JSON.stringify(message)})`);
    await b.evalPage(
      page,
      `chrome.storage.local.set({ llmConfig: { activeExternal: 'openai_compatible', models: { openai_compatible: 'test-model' }, compatibleBaseUrl: 'https://journal.example.org:${port}/v1' } })`,
    );
    check((await ask({ type: 'llm-vault-setup', password: 'Redirect-Probe-123' }))?.ok === true, '보관소를 만든다');
    check(
      (
        await ask({
          type: 'llm-vault-set-key',
          provider: 'openai_compatible',
          apiKey: KEY,
          baseUrl: `https://journal.example.org:${port}/v1`,
        })
      )?.ok === true,
      '호환 서버 키를 저장한다',
    );
    const result = await ask({ type: 'llm-test-connection' });
    check(result && result.ok === false, `연결 시험은 실패로 끝난다 ${JSON.stringify(result)}`);
    const first = seen.filter((r) => r.host === 'journal.example.org' && r.path.includes('chat/completions'));
    const second = seen.filter((r) => r.host === 'lib.opaque-univ.ac.kr');
    check(first.length >= 1, `첫 출처는 요청을 받았다 (${first.length})`);
    check(second.length === 0, `리다이렉트한 다른 출처는 아무 요청도 받지 않았다 ${JSON.stringify(second)}`);

    // 같은 보관소를 거의 동시에 갱신해도 서로의 항목을 덮어쓰지 않아야 한다.
    // 키는 전부 시험용이며 실제 제공자에는 요청하지 않는다.
    const [openai, anthropic] = await Promise.all([
      ask({ type: 'llm-vault-set-key', provider: 'openai', apiKey: 'sk-FAKE-OPENAI-1234' }),
      ask({ type: 'llm-vault-set-key', provider: 'anthropic', apiKey: 'sk-FAKE-CLAUDE-5678' }),
    ]);
    check(openai?.ok && anthropic?.ok, '보관소: 서로 다른 키를 동시에 저장한다');
    let status = (await ask({ type: 'llm-vault-status' }))?.status;
    check(
      status?.items?.openai?.last4 === '1234' &&
        status?.items?.anthropic?.last4 === '5678' &&
        status?.items?.openai_compatible?.last4 === '0001',
      `보관소: 동시 저장 뒤 세 제공자가 모두 남는다 ${JSON.stringify(status)}`,
    );
    const local = await b.evalPage(page, "chrome.storage.local.get('vault').then(JSON.stringify)");
    check(
      typeof local === 'string' &&
        !local.includes('sk-FAKE-OPENAI-1234') &&
        !local.includes('sk-FAKE-CLAUDE-5678') &&
        !local.includes(KEY),
      '보관소: 로컬 저장소에 API 키 평문이 없다',
    );
    check((await ask({ type: 'llm-vault-lock' }))?.ok === true, '보관소: 잠근다');
    status = (await ask({ type: 'llm-vault-status' }))?.status;
    check(status?.exists === true && status?.unlocked === false, '보관소: 잠겨도 암호화된 항목은 남는다');
    check(
      (await ask({ type: 'llm-vault-unlock', password: 'wrong-password' }))?.reason === 'wrong-password',
      '보관소: 틀린 암호를 거부한다',
    );
    check(
      (await ask({ type: 'llm-vault-unlock', password: 'Redirect-Probe-123' }))?.ok === true,
      '보관소: 기존 암호로 세 항목을 복호화한다',
    );

    // 저장 중 초기화가 들어와도 어느 작업이 먼저 도착하든 삭제한 보관소가 다시 생기면 안 된다.
    const [write, reset] = await Promise.all([
      ask({ type: 'llm-vault-set-key', provider: 'google', apiKey: 'fake-google-key-9012' }),
      ask({ type: 'llm-vault-reset' }),
    ]);
    status = (await ask({ type: 'llm-vault-status' }))?.status;
    const session = await b.evalPage(page, "chrome.storage.session.get('vaultUnlocked').then(JSON.stringify)");
    check(
      reset?.ok === true &&
        (write?.ok === true || ['locked', 'no-vault'].includes(write?.reason)) &&
        status?.exists === false &&
        status?.unlocked === false &&
        session === '{}',
      `보관소: 동시 저장과 초기화 뒤 키가 복구되지 않는다 ${JSON.stringify({ write, reset, status, session })}`,
    );
  } finally {
    await b.close();
    server.close();
  }
  console.log(`\n${failures.length ? 'FAIL' : 'PASS'}: 리다이렉트 확인 ${failures.length}건 실패`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
