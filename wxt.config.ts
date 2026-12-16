import { E2E_ONLY_ENTRYPOINTS, E2E_TEST_HOST_PATTERNS } from './e2e/build';
import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import { registeredMatchPatterns } from './src/core/sites/registry';

// 2.10(PLAN.md S8.1): 콘텐츠 스크립트와 필수 호스트 권한은 등록 사이트로 한정한다.
// 그 밖의 사이트는 사용자가 팝업에서 허용할 때 선택 권한(optional_host_permissions)으로 받는다.
// tabs·webNavigation은 "방문 기록 확인" 설치 경고를 띄우므로 쓰지 않는다(2.10b, S8.4). 탭 관계는 탭 ID로 추적한다.
//
// e2e 전용 빌드(WXT_E2E=1): 테스트용 가짜 호스트를 필수 호스트 권한에만 더한다. e2e는 허용 창을 누를 수 없으므로
// 권한을 미리 갖게 하고, 허용 목록을 넣으면 실제 등록 경로(allowed-registration)로 스크립트가 등록된다.
// 콘텐츠 스크립트 matches에는 넣지 않는다. 결과는 .output-e2e에 따로 두어 운영 zip에 섞이지 않게 한다.
// check:build가 운영 빌드에 이 호스트가 없는지 확인한다.
const E2E = process.env.WXT_E2E === '1';
// 개발 서버와 직접 설치용 빌드에만 쓰는 공개키. 개인키는 저장하지 않는다.
const DEV_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAycD4j7FsMY62ptKt3sQUATu8xGgtuMMx55fVd5MRsgeq4KXGXZW3F6KQow1yaMuMGems1r2DUJM4uKmL1zeJG23y4PyZaIE2cVtOUlO1CYI0mG6qw4QvvrPdV4Ga55C9xe3pdCBYT4Lwdvh99n0/w9nAEW/+ixp0VGumA/zoaAiiSu4zauBs2W/nEmURE0ks2ZXh+RAJtuPo9JdosC6iLJ3ZtTNJus9g7HTNkDFPqmxu1tcKc8JnS34qWYDMjva6t8pbkP+a5zR2VkU4BPoNqrjHfx6adCtG7PZ9y95smNZNRG6h6v+aqsQpqOf0SkbdYppfRI7ea/UFylMl3cFj1QIDAQAB';
// pdf.js의 미리 정의된 CJK CMap(ToUnicode 없는 한글 글꼴을 읽는 데 필요)과 그 라이선스를 /pdfjs/로 복사한다.
const PDFJS_DIR = path.resolve('node_modules/pdfjs-dist');
const pdfjsAssets = () => [
  ...fs.readdirSync(path.join(PDFJS_DIR, 'cmaps')).map((name) => ({
    absoluteSrc: path.join(PDFJS_DIR, 'cmaps', name),
    relativeDest: `pdfjs/cmaps/${name}`,
  })),
  { absoluteSrc: path.join(PDFJS_DIR, 'LICENSE'), relativeDest: 'pdfjs/LICENSE' },
];
export default defineConfig({
  srcDir: 'src',
  outDir: E2E ? '.output-e2e' : '.output',
  imports: false,
  // 3.8(PLAN.md 9.5): 팝업·옵션 화면은 React로 쓴다. 콘텐츠 스크립트·백그라운드에서는 React를 import하지 않는다.
  // 4.12: 화면 문자열은 src/locales/<언어>.yml(@wxt-dev/i18n). 언어는 브라우저 언어를 따른다(browser.i18n은 언어를 고를 수 없다).
  modules: ['@wxt-dev/module-react', '@wxt-dev/i18n/module'],
  // Tailwind CSS v4: tailwindcss를 import하는 CSS(src/ui/styles/app.css)만 처리한다. 콘텐츠 스크립트에는 CSS를 넣지 않는다.
  vite: () => ({ plugins: [tailwindcss()] }),
  hooks: {
    'build:manifestGenerated': ({ config }, manifest) => {
      if (!E2E && (config.command === 'serve' || config.mode === 'unpacked')) {
        manifest.key = DEV_PUBLIC_KEY;
      }
    },
    'zip:start': ({ config }) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(config.outDir, 'manifest.json'), 'utf8'));
      if (E2E || config.mode !== 'production' || 'key' in manifest) {
        throw new Error('배포 ZIP은 key가 없는 운영 빌드에서만 만들 수 있습니다.');
      }
    },
    // 진입점 옆의 단위 테스트는 WXT가 독립 실행 스크립트로 읽기 전에 제외한다.
    'entrypoints:found': (_wxt, entries) => {
      for (let i = entries.length - 1; i >= 0; i--)
        if (/\.test\.tsx?$/.test(entries[i]!.inputPath)) entries.splice(i, 1);
    },
    'entrypoints:resolved': (_wxt, entrypoints) => {
      if (E2E) return;
      for (let i = entrypoints.length - 1; i >= 0; i--)
        if (E2E_ONLY_ENTRYPOINTS.includes(entrypoints[i]?.name ?? '')) entrypoints.splice(i, 1);
    },
    'build:publicAssets': (_wxt, files) => {
      files.push(...pdfjsAssets());
    },
  },
  manifest: {
    default_locale: 'ko',
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    // alarms(5.8): 키 보관소 자동 잠금. 설치 경고가 없다.
    // offscreen(6.9): 다운로드 후 자동 보정이 PDF를 읽는 문서(설치 경고 없음)
    permissions: ['downloads', 'storage', 'activeTab', 'scripting', 'alarms', 'offscreen'],
    host_permissions: [...registeredMatchPatterns(), ...(E2E ? E2E_TEST_HOST_PATTERNS : [])],
    // HTTP는 HTTP 학교 프록시와 로컬 LLM 주소(11.8) 때문이다.
    optional_permissions: ['notifications'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: '__MSG_extName__',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
  },
});
