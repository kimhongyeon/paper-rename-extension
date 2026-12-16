// node e2e/warnings.ts [--ext DIR] [--compare FILE ...]
// 7.1(PLAN.md 16.1, V26): 운영 빌드의 설치 경고 문구를 실제 크로미움에서 잰다(2.10·2.10b와 같은 방법:
// chrome.management.getPermissionWarningsByManifest). 한국어·영어 두 언어로 재고, 목표(등록 사이트 접근·다운로드 관리 두 줄)와
// 다르면 실패한다. pnpm build 뒤에 돈다(check:build처럼 빌드 결과를 읽는다).
// --compare로 다른 manifest(예: 0.2.1)를 함께 재어 비교용으로 보인다(판정에는 넣지 않는다).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, sleep, type Json } from './harness.ts';

const argv = process.argv.slice(2);
const arg = (k: string, d: string): string => {
  const i = argv.indexOf(k);
  return i >= 0 ? (argv[i + 1] ?? d) : d;
};
const EXT = path.resolve(arg('--ext', path.join(import.meta.dirname, '../.output/chrome-mv3')));
const COMPARE = argv.flatMap((value, i) => (argv[i - 1] === '--compare' ? [path.resolve(value)] : []));
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}

const EXPECTED: Record<string, string[]> = {
  ko: ['여러 웹사이트의 데이터를 읽고 변경', '다운로드 관리'],
  en: ['Read and change your data on a number of websites', 'Manage your downloads'],
};

/** 경고만 보면 되므로 이름·설명의 __MSG_ 자리는 글자로 바꾼다 */
function manifestText(file: string): string {
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as Json;
  for (const field of ['name', 'description', 'short_name', 'action'] as const) {
    if (field === 'action') {
      if (manifest.action?.default_title?.startsWith?.('__MSG_')) manifest.action.default_title = 'x';
    } else if (typeof manifest[field] === 'string' && manifest[field].startsWith('__MSG_')) manifest[field] = 'x';
  }
  delete manifest.default_locale;
  delete manifest.key;
  return JSON.stringify(manifest);
}

async function measure(lang: string, manifests: string[]): Promise<string[][]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-warn-'));
  const b = await launch({ extensions: [EXT], downloadDir: dir, lang });
  try {
    let worker;
    for (let i = 0; i < 30 && !worker; i++) {
      worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (!worker) await sleep(100);
    }
    if (!worker) throw new Error('확장 서비스 워커를 찾지 못했다');
    const results: string[][] = [];
    for (const text of manifests) {
      results.push(
        await b.evalIn(
          worker.targetId,
          `new Promise((ok, no) => chrome.management.getPermissionWarningsByManifest(${JSON.stringify(text)}, (w) => chrome.runtime.lastError ? no(new Error(chrome.runtime.lastError.message)) : ok(w)))`,
        ),
      );
    }
    return results;
  } finally {
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const files = [path.join(EXT, 'manifest.json'), ...COMPARE];
  const texts = files.map(manifestText);
  let failed = 0;
  for (const lang of ['ko', 'en']) {
    const [mine, ...others] = await measure(lang, texts);
    const ok = JSON.stringify(mine) === JSON.stringify(EXPECTED[lang]);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  [${lang}] 운영 빌드 설치 경고 ${JSON.stringify(mine)}`);
    others.forEach((warnings, i) => console.log(`      [${lang}] 비교 ${files[i + 1]}: ${JSON.stringify(warnings)}`));
  }
  console.log(`\n${failed ? 'FAIL' : 'PASS'}: 설치 경고 ${failed}건 다름`);
  process.exit(failed ? 1 : 0);
}
main();
