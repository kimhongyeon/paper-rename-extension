// node e2e/run.ts [--ext DIR] [--only name] [--repeat N]
// 원본: legacy-paper/tools/e2e/run.js. 두 확장 대신 통합 e2e 빌드(.output-e2e/chrome-mv3, pnpm build:e2e) 하나를 올린다.
// 설치 순서(--order), 한쪽만(--solo), 서로 찾기(--discover) 옵션은 확장이 하나라 없앴다.
// 실행 전에 `pnpm build:e2e`가 필요하다(package.json의 test:e2e가 한다).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { server } from './server.ts';
import {
  E2E_ALLOWED_SITES,
  launch,
  PORT,
  seedAllowedSites,
  sleep,
  type Browser,
  type Json,
  type Page,
} from './harness.ts';

const argv = process.argv.slice(2);
const arg = (k: string, d: string): string => {
  const i = argv.indexOf(k);
  if (i < 0) return d;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) {
    console.error(`${k} 다음에 값을 지정해야 한다.`);
    process.exit(2);
  }
  return value;
};
const EXT = path.resolve(arg('--ext', path.join(import.meta.dirname, '../.output-e2e/chrome-mv3')));
const ONLY = arg('--only', '');
const REPEAT = Number(arg('--repeat', '1'));
// --unallowed-only는 허용 여부에 따라 기대 파일명이 달라지는 시나리오만 검사한다.
const UNALLOWED_ONLY = argv.includes('--unallowed-only');
const ALLOW = !argv.includes('--no-allow') && !UNALLOWED_ONLY;
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}
if (!Number.isSafeInteger(REPEAT) || REPEAT < 1) {
  console.error('--repeat에는 1 이상의 정수를 지정해야 한다.');
  process.exit(2);
}

const KCI = (id: string) =>
  `https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=${id}`;
const T1 = '백제 한성기 토기의 편년';
const T2 = '고구려 산성의 축조 기법';
const KCI_FILE_1 = '김철수, 2024, 「백제 한성기 토기의 편년」, 『백제학보』 제48호, 백제학회.pdf';
const KCI_FILE_2 = '이영희·박민수, 2023, 「고구려 산성의 축조 기법」, 『고구려발해연구』 제75호, 고구려발해학회.pdf';
const RG_TITLE = 'Graph neural networks for coastal sediment transport modelling';
const HERIPO_REPORT = 'https://heripo.app/basecamp?reportId=4038a7c8-2073-4b8e-b268-54b27d141cfe';
const ACADEMIA_WORK =
  'https://www.academia.edu/150000001/Graph_neural_networks_for_coastal_sediment_transport_modelling';
const RG_DETAIL =
  'https://www.researchgate.net/publication/390000001_Graph_neural_networks_for_coastal_sediment_transport_modelling';
const has = (s: string) => (name: string) => name.includes(s);
const eq = (s: string) => (name: string) => name.normalize('NFC') === s.normalize('NFC');

async function clickOpensPage(b: Browser, p: Page, selector: string, urlFragment: string): Promise<Page> {
  const before = new Set((await b.pageTargets()).map((t) => t.targetId));
  await b.click(p, selector);
  let found;
  for (let i = 0; i < 60 && !found; i++) {
    await sleep(100);
    found = (await b.pageTargets()).find((t) => !before.has(t.targetId) && t.url.includes(urlFragment));
  }
  if (!found) throw new Error(`no new page for ${urlFragment}`);
  const sessionId = await b.attach(found.targetId);
  await b.cdp.send('Runtime.enable', {}, sessionId);
  return { targetId: found.targetId, sessionId };
}
const RISS = (id: string) =>
  `https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=${id}`;

// Each scenario: steps(b) performs the user's actions; expect(name) checks the saved filename.
/** 시나리오: run(b)이 사용자 동작을 하고, expect(name)이 저장된 파일 이름을 본다 */
interface Scenario {
  name: string;
  run: (b: Browser) => Promise<unknown>;
  expect: (name: string) => boolean;
  expectNoAllow?: (name: string) => boolean;
}
const SCENARIOS: Scenario[] = [
  {
    name: 'kci-same-tab-link',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-same-tab-link-immediate',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-same-tab-after-long-read',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(6500);
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-new-tab-link',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#dl-blank');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-popup-viewer-then-download',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      const before = new Set((await b.pageTargets()).map((t) => t.targetId));
      await b.click(p, '#dl-popup');
      let popup;
      for (let i = 0; i < 50 && !popup; i++) {
        await sleep(100);
        popup = (await b.pageTargets()).find((t) => !before.has(t.targetId) && t.url.includes('OrteView'));
      }
      if (!popup) throw new Error('popup not opened');
      const s = await b.attach(popup.targetId);
      const pp = { targetId: popup.targetId, sessionId: s };
      await b.cdp.send('Runtime.enable', {}, s);
      await sleep(1500);
      await b.click(pp, '#viewer-dl');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-js-delayed-navigation',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#dl-js');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-hidden-iframe',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#dl-iframe');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-blob-download',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#dl-blob');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-form-post',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#dl-form');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-direct-pdf-url-typed',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(1500);
      await b.goto(
        p,
        'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=ART1',
      );
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-two-tabs-download-from-background-one',
    run: async (b) => {
      const p1 = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.newPage(KCI('ART2'));
      await sleep(700);
      await b.click(p1, '#dl-same');
      return p1;
    },
    expect: eq(KCI_FILE_1),
  },
  {
    name: 'kci-two-tabs-download-second',
    run: async (b) => {
      await b.newPage(KCI('ART1'));
      await sleep(700);
      const p2 = await b.newPage(KCI('ART2'));
      await sleep(700);
      await b.click(p2, '#dl-same');
      return p2;
    },
    expect: eq(KCI_FILE_2),
  },
  {
    name: 'kci-navigate-between-papers-same-tab',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(700);
      await b.click(p, '#nav-other');
      await sleep(1500);
      await b.click(p, '#dl-same');
      return p;
    },
    expect: eq(KCI_FILE_2),
  },
  {
    name: 'kci-worker-asleep-before-click',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(1500);
      await b.stopWorkers();
      await sleep(300);
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-worker-asleep-immediate-click',
    run: async (b) => {
      await b.stopWorkers();
      const p = await b.newPage(KCI('ART1'));
      await b.stopWorkers();
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'riss-search-list-row1',
    run: async (b) => {
      const p = await b.newPage('https://www.riss.kr/search/Search.do?query=x');
      await sleep(700);
      await b.click(p, '#riss-dl-0');
      return p;
    },
    expect: eq('김철수, 2024, 「백제 한성기 토기의 편년」, 『백제학보』, 백제학회.pdf'),
  },
  {
    name: 'riss-search-list-row2',
    run: async (b) => {
      const p = await b.newPage('https://www.riss.kr/search/Search.do?query=x');
      await sleep(700);
      await b.click(p, '#riss-dl-1');
      return p;
    },
    expect: eq('이영희·박민수, 2023, 「고구려 산성의 축조 기법」, 『고구려발해연구』, 고구려발해학회.pdf'),
  },
  {
    name: 'riss-school-proxy-row2',
    run: async (b) => {
      const p = await b.newPage('https://www-riss-kr-ssl.openlib.uos.ac.kr/search/Search.do?query=x');
      await sleep(700);
      await b.click(p, '#riss-dl-1');
      return p;
    },
    expect: eq('이영희·박민수, 2023, 「고구려 산성의 축조 기법」, 『고구려발해연구』, 고구려발해학회.pdf'),
    expectNoAllow: eq('FullText.pdf'),
  },
  {
    name: 'unknown-journal-with-citation-meta',
    run: async (b) => {
      const p = await b.newPage('https://journal.example.org/article/ART2');
      await sleep(1500);
      await b.click(p, '#j-dl');
      return p;
    },
    expect: has(T2),
    expectNoAllow: eq('ART2.pdf'),
  },
  {
    // 2.10(PLAN.md S8.2): 일회성 추출. 실제로는 팝업을 열 때 activeTab으로 넣는다(CDP는 툴바를 누를 수 없어
    // 워커에서 같은 파일을 넣는다). --no-allow에서는 이 주입이 없으면 이름이 바뀌지 않는다(위 시나리오 참고).
    // 허용 상태에서는 이미 들어간 스크립트와 겹쳐도 한 번만 시작하는지 본다.
    name: 'one-shot-injection-unknown-journal',
    run: async (b) => {
      const p = await b.newPage('https://journal.example.org/article/ART2');
      await sleep(800);
      const sw = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      if (!sw) throw new Error('확장 서비스 워커가 없다');
      const injected = await b.evalIn(
        sw.targetId,
        `chrome.tabs.query({ url: 'https://journal.example.org/*' }).then(([tab]) =>
          chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content-scripts/content.js'] })
        ).then(() => true, (e) => String(e))`,
      );
      if (injected !== true) throw new Error(`주입 실패: ${injected}`);
      await sleep(1200);
      await b.click(p, '#j-dl');
      return p;
    },
    expect: has(T2),
  },
  {
    name: 'nrich-report',
    run: async (b) => {
      const p = await b.newPage('https://portal.nrich.go.kr/kor/originalUsrView.do?menuIdx=1046');
      await sleep(1500);
      await b.click(p, '#nrich-dl');
      return p;
    },
    expect: (name) => name === '국립경주문화유산연구소, 2025, 경주 월성 발굴조사 보고서 - C지구 가구역.pdf',
  },
  {
    name: 'nrich-report-worker-asleep',
    run: async (b) => {
      const p = await b.newPage('https://portal.nrich.go.kr/kor/originalUsrView.do?menuIdx=1046');
      await sleep(1500);
      await b.stopWorkers();
      await b.click(p, '#nrich-dl');
      return p;
    },
    expect: (name) => name === '국립경주문화유산연구소, 2025, 경주 월성 발굴조사 보고서 - C지구 가구역.pdf',
  },
  {
    name: 'heritage-report',
    run: async (b) => {
      const p = await b.newPage('https://www.heritage.go.kr/heri/cul/culSelectDetail.do');
      await sleep(1500);
      await b.click(p, '#heri-dl');
      return p;
    },
    expect: (name) => name.includes('경주 월성') && name.includes('2021'),
  },
  {
    name: 'riss-detail-provider-popup-download',
    run: async (b) => {
      const p = await b.newPage(RISS('ART2'));
      await sleep(6000);
      const pp = await clickOpensPage(b, p, '#riss-provider', 'pdfView.do');
      await sleep(1500);
      await b.click(pp, '#dbpia-viewer-dl');
      return p;
    },
    expect: has(T2),
  },
  {
    name: 'riss-detail-direct-download',
    run: async (b) => {
      const p = await b.newPage(RISS('ART1'));
      await sleep(1000);
      await b.click(p, '#riss-detail-dl');
      return p;
    },
    expect: has(T1),
  },
  {
    // B11(3.10): 팝업에서 고친 제목이 그 논문의 다운로드 이름에 쓰인다. 확장 페이지에서 팝업과 같은 메시지를 보낸다(탭 정보의 열쇠를 돌려준다)
    // (실제 크롬의 메시지 관문·session 저장을 거친다).
    name: 'riss-detail-popup-edit-then-download',
    run: async (b) => {
      const p = await b.newPage(RISS('ART1'));
      await sleep(1000);
      const worker = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
      const extId = worker ? worker.url.split('/')[2] : '';
      const page = await b.newPage(`chrome-extension://${extId}/popup.html`);
      await sleep(500);
      const saved = await b.evalPage(
        page,
        `(async () => {
          const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(RISS('ART1'))} });
          const info = await chrome.runtime.sendMessage({ type: 'paper-rename-get-tab-page-info', tabId: tab.id });
          if (!info || !info.paperKey) return false;
          const r = await chrome.runtime.sendMessage({ type: 'paper-rename-set-user-edits', target: { paperKey: info.paperKey }, edits: { titleMain: '팝업에서 고친 제목' } });
          return Boolean(r && r.success);
        })()`,
      );
      if (!saved) throw new Error('고친 값을 저장하지 못했다');
      await b.closePage(page);
      await b.click(p, '#riss-detail-dl');
      return p;
    },
    expect: eq('김철수, 2024, 「팝업에서 고친 제목」, 『백제학보』 제48호, 백제학회.pdf'),
  },
  {
    name: 'riss-detail-provider-popup-worker-asleep',
    run: async (b) => {
      const p = await b.newPage(RISS('ART1'));
      await sleep(1500);
      const pp = await clickOpensPage(b, p, '#riss-provider', 'pdfView.do');
      await sleep(1500);
      await b.stopWorkers();
      await sleep(300);
      await b.click(pp, '#dbpia-viewer-dl');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'path-wrapper-proxy-kci',
    run: async (b) => {
      const p = await b.newPage(
        'https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART2',
      );
      await sleep(1000);
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T2),
    expectNoAllow: eq('ART2.pdf'),
  },
  {
    name: 'opaque-proxy-riss-detail',
    run: async (b) => {
      const p = await b.newPage('https://lib.opaque-univ.ac.kr/search/detail/DetailView.do?control_no=ART2');
      await sleep(1500);
      await b.click(p, '#riss-detail-dl');
      return p;
    },
    expect: has(T2),
    expectNoAllow: eq('FullText.pdf'),
  },
  {
    name: 'google-scholar-pdf-link',
    run: async (b) => {
      const p = await b.newPage('https://scholar.google.co.kr/scholar?q=x');
      await sleep(1000);
      await b.click(p, '#gs-pdf-1');
      return p;
    },
    expect: has(T2),
  },
  // 4.9: 리서치게이트 상세 화면의 본 논문 Download는 화면의 서지로, 같은 화면의 다른 논문 Download는 원래 이름 그대로.
  {
    name: 'researchgate-main-download',
    run: async (b) => {
      const p = await b.newPage(RG_DETAIL);
      await sleep(1500);
      await b.click(p, '#rg-main-download');
      return p;
    },
    expect: has(RG_TITLE),
  },
  {
    name: 'researchgate-other-paper-download',
    run: async (b) => {
      const p = await b.newPage(RG_DETAIL);
      await sleep(1500);
      await b.click(p, '#rg-other-download');
      return p;
    },
    expect: eq('Wave-driven-erosion-benchmarks.pdf'),
  },
  // 4.10: 아카데미아 첨부 링크(CDN으로 넘어감)는 화면의 서지로. 논문 화면에서 같은 탭으로 프로필에 옮겨 가 받은 다른 첨부는 원래 이름(몇 초 뒤, 곧바로).
  {
    name: 'academia-attachment-via-cdn',
    run: async (b) => {
      const p = await b.newPage(ACADEMIA_WORK);
      await sleep(1500);
      await b.click(p, '#academia-attachment');
      return p;
    },
    expect: has(RG_TITLE),
  },
  {
    name: 'academia-work-then-profile-other-attachment',
    run: async (b) => {
      const p = await b.newPage(ACADEMIA_WORK);
      await sleep(1500);
      await b.goto(p, 'https://independent.academia.edu/MiraHalden');
      await sleep(6000);
      await b.click(p, '#academia-profile-attachment');
      return p;
    },
    expect: eq('other-libre.pdf'),
  },
  {
    name: 'academia-work-then-profile-other-attachment-quick',
    run: async (b) => {
      const p = await b.newPage(ACADEMIA_WORK);
      await sleep(1500);
      await b.goto(p, 'https://independent.academia.edu/MiraHalden');
      await sleep(700);
      await b.click(p, '#academia-profile-attachment');
      return p;
    },
    expect: eq('other-libre.pdf'),
  },
  // 4.10c: 헤리포 보고서 PDF는 그 보고서의 메타 태그로. 화면 안에서 다른 보고서로 옮겨 간 뒤 받은 PDF는 옮겨 간 보고서의 이름이다.
  {
    name: 'heripo-report-pdf',
    run: async (b) => {
      const p = await b.newPage(HERIPO_REPORT);
      await sleep(1500);
      await b.click(p, '#heripo-report-pdf');
      return p;
    },
    // D14: 보고서 방식(보고서 쪽 활성 프리셋, 기본은 기관, 연도, 제목).
    expect: eq('(재)백제문화재단, 2025, 부여 화지산 백제과원 및 둘레길조성사업부지 내 유적.pdf'),
  },
  {
    name: 'heripo-in-app-next-report-pdf',
    run: async (b) => {
      const p = await b.newPage(HERIPO_REPORT);
      await sleep(1500);
      await b.click(p, '#heripo-next');
      await sleep(2500);
      await b.click(p, '#heripo-report-pdf');
      return p;
    },
    expect: eq('국립해양유산연구소, 2025, 태안 마도 해역 수중발굴조사 보고서.pdf'),
  },
  {
    name: 'same-tab-wandered-to-blog',
    run: async (b) => {
      const p = await b.newPage(KCI('ART1'));
      await sleep(1500);
      await b.goto(p, 'https://www.example-blog.com/post');
      await sleep(700);
      await b.click(p, '#blog-dl');
      return p;
    },
    expect: eq('manual.pdf'),
  },
  {
    name: 'child-tab-wandered-to-blog',
    run: async (b) => {
      const p = await b.newPage(RISS('ART1'));
      await sleep(1500);
      const c = await clickOpensPage(b, p, '#riss-wander', 'example-blog');
      await sleep(1000);
      await b.click(c, '#blog-dl');
      return p;
    },
    expect: eq('manual.pdf'),
  },
  {
    name: 'heritage-tab-open-then-kci-download',
    run: async (b) => {
      await b.newPage('https://portal.nrich.go.kr/kor/originalUsrView.do?menuIdx=1046');
      await sleep(1500);
      const p = await b.newPage(KCI('ART1'));
      await sleep(1000);
      await b.click(p, '#dl-same');
      return p;
    },
    expect: has(T1),
  },
  {
    name: 'kci-tab-open-then-heritage-download',
    run: async (b) => {
      await b.newPage(KCI('ART1'));
      await sleep(1000);
      const p = await b.newPage('https://portal.nrich.go.kr/kor/originalUsrView.do?menuIdx=1046');
      await sleep(1500);
      await b.click(p, '#nrich-dl');
      return p;
    },
    expect: (name) => name === '국립경주문화유산연구소, 2025, 경주 월성 발굴조사 보고서 - C지구 가구역.pdf',
  },
  {
    // 2.10b: viewer.unlisted.example은 e2e 빌드도 권한이 없어 운영처럼 뷰어 탭의 주소가 보이지 않는다.
    name: 'riss-popup-to-unknown-viewer-host',
    run: async (b) => {
      const p = await b.newPage(RISS('ART2'));
      await sleep(5000);
      const pp = await clickOpensPage(b, p, '#riss-unlisted-viewer', 'viewer.unlisted.example');
      await sleep(1500);
      await b.click(pp, '#ext-viewer-dl');
      return p;
    },
    expect: has(T2),
  },
  {
    // 2.10b: 주소가 보이지 않는 뷰어 창에서 오래(15초 넘게) 읽은 뒤 받는다. 링크를 누를 때의 로딩이 "한참 뒤에 뜬 페이지"로
    // 잘못 기록되면 이름이 바뀌지 않는다.
    name: 'riss-popup-to-unknown-viewer-host-after-long-read',
    run: async (b) => {
      const p = await b.newPage(RISS('ART2'));
      await sleep(5000);
      const pp = await clickOpensPage(b, p, '#riss-unlisted-viewer', 'viewer.unlisted.example');
      await sleep(17000);
      await b.click(pp, '#ext-viewer-dl');
      return p;
    },
    expect: has(T2),
  },
  {
    // 2.10 리뷰: 사용자가 서지가 없는 뷰어 호스트를 사이트로 허용해도, 뷰어 페이지 제목("Document Viewer")이 아니라
    // 부모 탭(RISS)의 서지로 이름을 정한다. 허용은 스크립트를 돌리게 할 뿐 아무 페이지나 논문으로 보게 하지 않는다.
    name: 'riss-popup-to-allowed-viewer-host',
    run: async (b) => {
      await seedAllowedSites(b, [...E2E_ALLOWED_SITES, { origin: 'https://viewer.publisher.example', kind: 'site' }]);
      const p = await b.newPage(RISS('ART2'));
      await sleep(5000);
      const pp = await clickOpensPage(b, p, '#riss-ext-viewer', 'viewer.publisher.example');
      await sleep(1500);
      await b.click(pp, '#ext-viewer-dl');
      return p;
    },
    expect: has(T2),
  },
  {
    name: 'kci-no-referrer-navigation-to-cdn',
    run: async (b) => {
      const p = await b.newPage(KCI('ART2'));
      await sleep(1500);
      await b.click(p, '#dl-cdn-noref');
      return p;
    },
    expect: has(T2),
  },
  {
    name: 'unrelated-blog-untouched',
    run: async (b) => {
      const p = await b.newPage('https://www.example-blog.com/post');
      await sleep(700);
      await b.click(p, '#blog-dl');
      return p;
    },
    expect: eq('manual.pdf'),
  },
  {
    name: 'unrelated-after-paper-tab-open',
    run: async (b) => {
      await b.newPage(KCI('ART1'));
      await sleep(1000);
      const p = await b.newPage('https://www.example-blog.com/post');
      await sleep(700);
      await b.click(p, '#blog-dl');
      return p;
    },
    expect: eq('manual.pdf'),
  },
];

async function waitForDownload(dir: string, timeoutMs: number) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const files = fs.readdirSync(dir).filter((f) => !f.endsWith('.crdownload') && !f.startsWith('.'));
    if (files.length) {
      await new Promise((r) => setTimeout(r, 300));
      return fs.readdirSync(dir).filter((f) => !f.endsWith('.crdownload') && !f.startsWith('.'));
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return fs.readdirSync(dir).filter((f) => !f.endsWith('.crdownload') && !f.startsWith('.'));
}

async function main() {
  const scenarios = SCENARIOS.filter((s) => (!ONLY || s.name.includes(ONLY)) && (!UNALLOWED_ONLY || s.expectNoAllow));
  if (!scenarios.length) {
    console.error(`일치하는 다운로드 시나리오가 없다: ${ONLY}`);
    process.exit(2);
  }
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', r));
  const exts = [EXT];
  const results: { sc: string; ok: boolean; name: string; err: string }[] = [];
  for (let rep = 0; rep < REPEAT; rep++) {
    for (const sc of scenarios) {
      // Chrome이 예기치 않게 사라져 응답이 오지 않아도 CI가 무기한 멈추지 않는다.
      const watchdog = setTimeout(() => {
        console.error(`시나리오 제한시간 초과: ${sc.name}`);
        process.exit(1);
      }, 90_000);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-dl-'));
      const b = await launch({ extensions: exts, downloadDir: dir });
      let name = '',
        ok = false,
        err = '';
      try {
        await sleep(500);
        // 확장은 하나여야 한다(두 확장이 따로 깔린 상태를 시험하지 않도록).
        const workers = (await b.targets()).filter(
          (t) => t.type === 'service_worker' && t.url.endsWith('/background.js'),
        );
        if (workers.length !== 1) throw new Error(`확장 서비스 워커가 ${workers.length}개다(1개여야 한다)`);
        if (ALLOW) await seedAllowedSites(b);
        await sc.run(b);
        const t0 = Date.now();
        const files = await waitForDownload(dir, 15000);
        const took = Date.now() - t0;
        name = files.join(' | ') + `  [${took}ms]`;
        const expectName = !ALLOW && sc.expectNoAllow ? sc.expectNoAllow : sc.expect;
        ok = files.length === 1 && expectName(files[0] ?? '');
        if (!files.length) {
          // 진단: 크롬이 다운로드를 시작했는지, 어디서 멈췄는지 본다.
          try {
            const sw = (await b.targets()).find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));
            const items = sw
              ? await b.evalIn(sw.targetId, 'new Promise(r => chrome.downloads.search({}, r))')
              : 'no worker';
            err +=
              ' downloads=' +
              JSON.stringify(
                items && items.map
                  ? items.map((i: Json) => ({ s: i.state, f: i.filename, e: i.error, u: (i.url || '').slice(0, 60) }))
                  : items,
              );
            const pages = (await b.pageTargets()).map((t) => t.url.slice(0, 80));
            err += ' pages=' + JSON.stringify(pages);
          } catch (e2) {
            err += ' diag-failed ' + (e2 as Error).message;
          }
        }
      } catch (e) {
        err = (e as Error).message;
      }
      await b.close();
      fs.rmSync(dir, { recursive: true, force: true });
      clearTimeout(watchdog);
      results.push({ sc: sc.name, ok, name, err });
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${sc.name.padEnd(42)} ${name || '(no file)'} ${err}`);
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  if (REPEAT > 1) {
    // 반복 실행 시 시나리오별 실패 횟수를 모아 보여 준다(기준선 비교용, PLAN.md V1).
    const byName = new Map<string, number>();
    for (const r of results) byName.set(r.sc, (byName.get(r.sc) || 0) + (r.ok ? 0 : 1));
    console.log('\n시나리오별 실패 횟수(' + REPEAT + '회 중):');
    for (const [name, count] of byName) if (count) console.log(`  ${name}: ${count}`);
  }
  console.log(`\n${results.length - failed}/${results.length} passed (unified${ALLOW ? '' : ', no-allow'})`);
  server.close();
  process.exit(failed ? 1 : 0);
}
main();
