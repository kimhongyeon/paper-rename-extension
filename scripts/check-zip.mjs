// 배포 zip(`pnpm zip`의 결과)을 검사한다(PLAN.md 16.6, 7.6). `pnpm zip` 뒤에 실행한다(pnpm check:zip [--zip 파일] [--out 폴더]).
// - zip 안의 파일이 운영 빌드(.output/chrome-mv3)와 바이트까지 같다. 그래서 check:build(권한·등록 사이트·원격 코드)와
//   check:warnings(설치 경고)가 운영 빌드에 대해 확인한 것이 zip에도 그대로 맞는다.
// - 소스맵·소스·시험·픽스처·계획서·숨김 파일·e2e 전용 화면(pdf-check)이 없고, e2e 빌드(시험용 가짜 호스트)가 아니다.
// - manifest: version이 package.json과 같고, key가 없고, default_locale이 있다. 이름(75자)·설명(132자)이 두 언어에 있고 길이 안이다.
// - zip 크기와 콘텐츠 스크립트 크기를 보인다.
// 외부 도구(unzip) 없이 Node만으로 읽는다(원작자의 Windows에서도 돌게).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const ZIP = path.resolve(arg('--zip', `.output/${pkg.name}-${pkg.version}-chrome.zip`));
const OUT = path.resolve(arg('--out', '.output/chrome-mv3'));

// 크롬 manifest 문서(2026-12-07에 읽음): name 최대 75자, description 최대 132자.
const NAME_MAX = 75;
const DESCRIPTION_MAX = 132;
// wxt.config.ts의 E2E_ONLY_ENTRYPOINTS와 같다(운영 빌드에서 빠져야 한다)
const E2E_ONLY = ['pdf-check'];
const FORBIDDEN = [
  [/\.map$/i, '소스맵'],
  [/\.(ts|tsx|mts|cts)$/i, '소스(.ts)'],
  [/\.(test|spec)\./i, '시험 파일'],
  [/(^|\/)(fixtures?|tests?|e2e|node_modules|src)\//i, '시험·소스 폴더'],
  [/(^|\/)PLAN[^/]*$/i, '계획서'],
  [/(^|\/)\.[^/]*/, '숨김 파일'],
  [/(^|\/)__MACOSX\//, 'macOS 부산물'],
  [new RegExp(`(^|/)(${E2E_ONLY.join('|')})[./-]`), 'e2e 전용 화면'],
];

const failures = [];
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
}

/** zip을 읽어 { 이름: 내용 }을 돌려준다(저장·deflate만, ZIP64 없음: 확장 zip에는 충분하다) */
function readZip(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip의 끝 레코드를 찾지 못했다');
  const count = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 목록이 깨졌다');
    const method = buffer.readUInt16LE(p + 10);
    const compressed = buffer.readUInt32LE(p + 20);
    const nameLength = buffer.readUInt16LE(p + 28);
    const extraLength = buffer.readUInt16LE(p + 30);
    const commentLength = buffer.readUInt16LE(p + 32);
    const local = buffer.readUInt32LE(p + 42);
    const name = buffer.subarray(p + 46, p + 46 + nameLength).toString('utf8');
    p += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + compressed);
    if (method === 0) files.set(name, raw);
    else if (method === 8) files.set(name, zlib.inflateRawSync(raw));
    else throw new Error(`${name}: 모르는 압축 방식 ${method}`);
  }
  return files;
}

function listDir(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listDir(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

if (!fs.existsSync(ZIP)) {
  console.error(`zip이 없다: ${ZIP} (먼저 pnpm zip)`);
  process.exit(1);
}
const zipBytes = fs.readFileSync(ZIP);
const files = readZip(zipBytes);
const names = [...files.keys()].sort();

// 운영 빌드와 같다
const outNames = fs.existsSync(OUT) ? listDir(OUT).sort() : [];
check(
  JSON.stringify(names) === JSON.stringify(outNames),
  `zip의 파일 목록(${names.length}개)이 ${path.relative(process.cwd(), OUT)}(${outNames.length}개)와 같다`,
);
const differing = names.filter(
  (name) => outNames.includes(name) && !files.get(name).equals(fs.readFileSync(path.join(OUT, name))),
);
check(
  differing.length === 0,
  `zip 안의 파일이 운영 빌드와 바이트까지 같다${differing.length ? `: ${differing.join(', ')}` : ''}`,
);

// 들어가면 안 되는 것
for (const [pattern, label] of FORBIDDEN) {
  const hits = names.filter((name) => pattern.test(name));
  check(hits.length === 0, `${label} 없음${hits.length ? `: ${hits.slice(0, 5).join(', ')}` : ''}`);
}

// manifest
const manifestRaw = files.get('manifest.json');
check(Boolean(manifestRaw), 'manifest.json이 있다');
const manifest = manifestRaw ? JSON.parse(manifestRaw.toString('utf8')) : {};
check(manifest.manifest_version === 3, 'manifest_version이 3이다');
check(manifest.version === pkg.version, `version(${manifest.version})이 package.json(${pkg.version})과 같다`);
check(!('key' in manifest), 'manifest에 key가 없다');
check(Boolean(manifest.default_locale), `default_locale(${manifest.default_locale})이 있다`);
const manifestText = manifestRaw ? manifestRaw.toString('utf8') : '';
// e2e 빌드(WXT_E2E=1)는 시험용 가짜 호스트를 manifest에 넣는다(호스트는 하네스가 127.0.0.1로 돌린다)
const E2E_ONLY_HOSTS = JSON.parse(fs.readFileSync(new URL('./e2e-only-hosts.json', import.meta.url), 'utf8'));
const e2eHosts = E2E_ONLY_HOSTS.filter((host) => manifestText.includes(host));
check(
  e2eHosts.length === 0,
  `manifest에 e2e 전용 호스트가 없다(e2e 빌드가 아니다)${e2eHosts.length ? `: ${e2eHosts.join(', ')}` : ''}`,
);

// 이름·설명(두 언어)
const messageName = (value) => /^__MSG_(\w+)__$/.exec(String(value ?? ''))?.[1];
const locales = [
  ...new Set(names.filter((n) => /^_locales\/[^/]+\/messages\.json$/.test(n)).map((n) => n.split('/')[1])),
];
check(locales.includes(manifest.default_locale), `기본 언어(${manifest.default_locale})의 메시지가 있다`);
for (const [field, max] of [
  ['name', NAME_MAX],
  ['description', DESCRIPTION_MAX],
]) {
  const key = messageName(manifest[field]);
  for (const locale of locales) {
    const messages = JSON.parse(files.get(`_locales/${locale}/messages.json`).toString('utf8'));
    const value = key ? messages[key]?.message : manifest[field];
    const length = [...String(value ?? '')].length;
    check(Boolean(value) && length <= max, `${locale} ${field} ${length}자 ≤ ${max}`);
  }
}

// 크기
const content = manifest.content_scripts?.[0]?.js?.[0];
console.log(
  `정보  zip ${zipBytes.length.toLocaleString('en-US')}바이트, 풀면 ${[...files.values()].reduce((s, b) => s + b.length, 0).toLocaleString('en-US')}바이트, 파일 ${names.length}개`,
);
if (content && files.get(content))
  console.log(`정보  ${content} ${files.get(content).length.toLocaleString('en-US')}바이트`);

if (failures.length) {
  console.error(`\n${failures.length}건 실패`);
  process.exit(1);
}
console.log('\nzip 검사 통과');
