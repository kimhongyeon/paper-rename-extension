// 운영 빌드(.output/chrome-mv3)를 검사한다. `pnpm build` 뒤에 실행한다(pnpm check:build).
// - 권한·호스트 권한·콘텐츠 스크립트 범위가 기대값과 정확히 같은지(권한이 실수로 늘어나는 것을 막는다)
// - manifest에 개발용 key가 없는지
// - 콘텐츠 스크립트가 크기 상한 이하이고, 팝업·백그라운드 전용 라이브러리가 섞이지 않았는지
// 기대값은 단계마다 바꾼다(PLAN.md 6.16, S8.6). 개발 모드(wxt)는 권한을 자동으로 더하므로 검사 대상이 아니다.
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(process.argv[2] || '.output/chrome-mv3');

// 1단계 기대값: 기존 두 확장 manifest의 합집합.
const EXPECTED = {
  permissions: ['downloads', 'storage', 'tabs', 'webNavigation'],
  host_permissions: ['http://*/*', 'https://*/*'],
  optional_host_permissions: [],
  content_script_matches: ['http://*/*', 'https://*/*'],
};

// 1단계 완료 시점 콘텐츠 스크립트 크기(112,020바이트) + 20%.
const CONTENT_SCRIPT_MAX_BYTES = 134_500;

// 콘텐츠 스크립트에 들어가면 안 되는 라이브러리의 고유 문자열.
const FORBIDDEN_IN_CONTENT = [
  ['React', 'react.production'],
  ['React', '__SECRET_INTERNALS'],
  ['zod', 'ZodError'],
  ['AI SDK', '@ai-sdk'],
  ['pdf.js', 'pdfjsLib'],
];

const failures = [];
const sorted = (list) => [...(list || [])].sort();
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failures.push(message);
}

const manifestPath = path.join(OUT, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  console.error(`빌드 결과가 없다: ${OUT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

check(
  same(manifest.permissions, EXPECTED.permissions),
  `permissions = ${JSON.stringify(sorted(manifest.permissions))}`,
);
check(
  same(manifest.host_permissions, EXPECTED.host_permissions),
  `host_permissions = ${JSON.stringify(sorted(manifest.host_permissions))}`,
);
check(
  same(manifest.optional_host_permissions, EXPECTED.optional_host_permissions),
  `optional_host_permissions = ${JSON.stringify(sorted(manifest.optional_host_permissions))}`,
);
check(!('key' in manifest), 'manifest에 key가 없다');

const contentScripts = manifest.content_scripts || [];
const matches = contentScripts.flatMap((script) => script.matches || []);
check(same(matches, EXPECTED.content_script_matches), `content_scripts.matches = ${JSON.stringify(sorted(matches))}`);

for (const file of contentScripts.flatMap((script) => script.js || [])) {
  const code = fs.readFileSync(path.join(OUT, file), 'utf8');
  const bytes = Buffer.byteLength(code);
  check(bytes <= CONTENT_SCRIPT_MAX_BYTES, `${file} 크기 ${bytes}바이트 ≤ ${CONTENT_SCRIPT_MAX_BYTES}`);
  for (const [name, marker] of FORBIDDEN_IN_CONTENT) {
    check(!code.includes(marker), `${file}에 ${name}가 없다`);
  }
}

console.log(`\n${failures.length ? 'FAIL' : 'PASS'}: 빌드 검사 ${failures.length}건 실패`);
process.exit(failures.length ? 1 : 0);
