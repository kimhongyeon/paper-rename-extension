// pnpm check:zip [--zip 파일] [--out 폴더]로 배포 파일과 운영 빌드를 바이트 단위로 대조한다.
import { check, checkManifest } from './checks.ts';
import { E2E_ONLY_ENTRYPOINTS } from '../e2e/build.ts';
import pkg from '../package.json' with { type: 'json' };
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const { values } = parseArgs({ options: { zip: { type: 'string' }, out: { type: 'string' } } });
const ZIP = path.resolve(values.zip ?? `.output/${pkg.name}-${pkg.version}-chrome.zip`);
const OUT = path.resolve(values.out ?? '.output/chrome-mv3');
// 크롬 manifest 문서(2026-12-07에 읽음): name 최대 75자, description 최대 132자.
const NAME_MAX = 75;
const DESCRIPTION_MAX = 132;
const FORBIDDEN: [RegExp, string][] = [
  [/\.map$/i, '소스맵'],
  [/\.(ts|tsx|mts|cts)$/i, '소스(.ts)'],
  [/\.(test|spec)\./i, '시험 파일'],
  [/(^|\/)(fixtures?|tests?|e2e|node_modules|src)\//i, '시험·소스 폴더'],
  [/(^|\/)PLAN[^/]*$/i, '계획서'],
  [/(^|\/)\.[^/]*/, '숨김 파일'],
  [/(^|\/)__MACOSX\//, 'macOS 부산물'],
  [new RegExp(`(^|/)(${E2E_ONLY_ENTRYPOINTS.join('|')})[./-]`), 'e2e 전용 화면'],
];

/** zip을 읽어 { 이름: 내용 }을 돌려준다(저장·deflate만, ZIP64 없음: 확장 zip에는 충분하다) */
function readZip(buffer: Buffer) {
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
  const files = new Map<string, Buffer>();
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
    if (files.has(name)) throw new Error(name + ' 중복 항목');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + compressed);
    if (method === 0) files.set(name, raw);
    else if (method === 8) files.set(name, zlib.inflateRawSync(raw));
    else throw new Error(`${name}: 모르는 압축 방식 ${method}`);
  }
  return files;
}

if (!fs.existsSync(ZIP)) {
  console.error(`zip이 없다: ${ZIP} (먼저 pnpm build:zip)`);
  process.exit(1);
}
const zipBytes = fs.readFileSync(ZIP);
const files = readZip(zipBytes);
const names = [...files.keys()].sort();

// 운영 빌드와 같다
const outNames = fs.existsSync(OUT)
  ? fs
      .readdirSync(OUT, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => path.relative(OUT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
      .sort()
  : [];
check(
  JSON.stringify(names) === JSON.stringify(outNames),
  `zip의 파일 목록(${names.length}개)이 ${path.relative(process.cwd(), OUT)}(${outNames.length}개)와 같다`,
);
const differing = names.filter(
  (name) => outNames.includes(name) && !files.get(name)!.equals(fs.readFileSync(path.join(OUT, name))),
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
checkManifest(manifest);
check(Boolean(manifest.default_locale), `default_locale(${manifest.default_locale})이 있다`);
// 이름·설명(두 언어)
const messageName = (value: unknown) => /^__MSG_(\w+)__$/.exec(String(value ?? ''))?.[1];
const locales = [
  ...new Set(names.filter((n) => /^_locales\/[^/]+\/messages\.json$/.test(n)).map((n) => n.split('/')[1]!)),
];
for (const locale of ['ko', 'en']) check(locales.includes(locale), locale + ' 메시지가 있다');
check(locales.includes(manifest.default_locale), `기본 언어(${manifest.default_locale})의 메시지가 있다`);
for (const [field, max] of [
  ['name', NAME_MAX],
  ['description', DESCRIPTION_MAX],
] as const) {
  const key = messageName(manifest[field]);
  for (const locale of locales) {
    const messages = JSON.parse(files.get(`_locales/${locale}/messages.json`)!.toString('utf8'));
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
  console.log(`정보  ${content} ${files.get(content)!.length.toLocaleString('en-US')}바이트`);
