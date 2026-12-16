// 지원 학술 사이트 전체 × (직접 접속 / 학교 프록시 호스트 인코딩 / 경로 감싸기 프록시) E2E.
// node e2e/sites.ts [--ext DIR] [--only key]
// 각 픽스처의 저자·연도·제목·학술지·권호·기관을 기본 양식에 적용한 전체 파일명을 확인한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { launch, PORT, seedAllowedSites, sleep, tlsOptions } from './harness.ts';
// 기본은 테스트용 학교 프록시를 허용한 상태로 돈다. --no-allow면 허용하지 않은 상태.
const ALLOW = !process.argv.includes('--no-allow');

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
if (!fs.existsSync(path.join(EXT, 'manifest.json'))) {
  console.error(`빌드 결과가 없다: ${EXT}. 먼저 pnpm build를 실행한다.`);
  process.exit(2);
}
const EXPECTED_FILENAMES: Record<string, string> = {
  riss: '김영희·박철수, 2025, 「근대 문학의 매체성과 독자 잡지 문화를 중심으로」, 『한국문학연구』 42(3), 한국문학회.pdf',
  kci: '이민정, 2024, 「한국 고전 서사의 공간 연구」, 『고전문학과 해석』 18(2), 한국고전문학회.pdf',
  kiss: '최하늘·장수진, 2023, 「일제강점기 잡지 번역의 양상」, 『현대문학사』 12(1), 현대문학사학회.pdf',
  dbpia: '서도윤, 2022, 「문학장과 출판 네트워크」, 『인문학연구』 9(4), 인문학연구소.pdf',
  earticle: '한지우, 2021, 「근대 독서 문화의 형성」, 『독서문화연구』 7(1), 독서문화학회.pdf',
  scholar: '오나래, 2020, 「서사 구조와 기억의 정치」, 『문화와 서사』 5(2), 문화서사학회.pdf',
  koreascience: '강민호·유서연, 2024, 「과학기술 지식정보 활용 연구」, 『정보관리학회지』 39(2), 한국정보관리학회.pdf',
  scienceon: '정다은, 2023, 「데이터 기반 연구성과 분석」, 『한국데이터정보과학회지』 31(4), 한국데이터정보과학회.pdf',
  krm: '문하린, 2022, 「지역 문화 연구의 자료화 방안」, 『인문사회연구』 14(1), 한국인문사회학회.pdf',
  nanet: '정해인, 2021, 「고려시대 청자 가마터 연구 nanet」, 『미술사학연구』 제310호.pdf',
  nl: '정해인, 2021, 「고려시대 청자 가마터 연구 nl」, 『미술사학연구』 제310호.pdf',
  seoul:
    '이지희, 2022, 「조선 전기 청기와의 제작과 유약 원료의 수급문제」, 『서울과 역사』 제111호, 서울역사편찬원.pdf',
  dcollection:
    '임초롱·주상훈, 2022, 「경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징」, 『문화재』 55(1), 국립문화재연구소.pdf',
};

const SITES: [string, string, string][] = [
  ['riss', 'www.riss.kr', '/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=abc'],
  ['kci', 'www.kci.go.kr', '/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART00001'],
  ['kiss', 'kiss.kstudy.com', '/Detail/Ar?key=3912345'],
  ['dbpia', 'www.dbpia.co.kr', '/journal/articleDetail?nodeId=NODE11111111'],
  ['earticle', 'www.earticle.net', '/Article/A412345'],
  ['scholar', 'scholar.kyobobook.co.kr', '/article/detail/4010012345'],
  ['koreascience', 'www.koreascience.kr', '/article/JAKO202412345678.page'],
  ['scienceon', 'scienceon.kisti.re.kr', '/srch/selectPORSrchArticle.do?cn=JAKO202412345678'],
  ['krm', 'www.krm.or.kr', '/krmts/search/detailview/research.html?dbGubun=SD&m201_id=10012345'],
  ['nanet', 'dl.nanet.go.kr', '/detail/KDMT1202112345'],
  ['nl', 'www.nl.go.kr', '/NL/contents/search.do?resultType=detail&cn=KINX2021123'],
  ['seoul', 'history.seoul.go.kr', '/archive/bbsctt/view.do?bbscttSn=2212200487'],
  ['dcollection', 'scholar.dcollection.net', '/srch/srchDetail/200000611177'],
];

// 학교 프록시 호스트 인코딩(서울시립대 openlib 형식): www.riss.kr -> www-riss-kr-ssl.openlib.uos.ac.kr
const encodeProxyHost = (host: string) => `${host.replace(/\./g, '-')}-ssl.openlib.uos.ac.kr`;
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

function siteForHost(host: string) {
  const plain = host.endsWith('.openlib.uos.ac.kr')
    ? host
        .replace(/\.openlib\.uos\.ac\.kr$/, '')
        .replace(/-ssl$/, '')
        .replace(/-/g, '.')
    : host;
  return SITES.find(([, h]) => h === plain);
}

const server = https.createServer(tlsOptions(), (req, res) => {
  const host = (req.headers.host || '').split(':')[0] ?? '';
  let reqPath = req.url ?? '';
  let site = siteForHost(host);
  if (host === 'libproxy.univ.ac.kr' && reqPath.startsWith('/_Lib_Proxy_Url/')) {
    const inner = new URL(reqPath.slice('/_Lib_Proxy_Url/'.length));
    site = siteForHost(inner.hostname);
    reqPath = inner.pathname + inner.search;
  }
  if (reqPath.startsWith('/download/') || reqPath.startsWith('/_Lib_Proxy_Url/download')) {
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="download.pdf"',
    });
    return res.end(PDF);
  }
  if (!site) {
    res.writeHead(404);
    return res.end();
  }
  const html = fs
    .readFileSync(path.join(import.meta.dirname, 'fixtures', `${site[0]}.html`), 'utf8')
    .replace(/<\/body>/i, '<p><a id="site-dl" href="/download/file.do?no=1">원문 PDF 다운로드</a></p></body>');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

async function waitForFile(dir: string, ms: number) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const files = fs.readdirSync(dir).filter((f) => !f.endsWith('.crdownload') && !f.startsWith('.'));
    if (files.length) return files;
    await sleep(100);
  }
  return [];
}

async function main() {
  const sites = SITES.filter((s) => !ONLY || s[0] === ONLY);
  if (!sites.length) {
    console.error(`일치하는 사이트가 없다: ${ONLY}`);
    process.exit(2);
  }
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', r));
  const exts = [EXT];
  let pass = 0,
    total = 0;
  for (const [key, host, pagePath] of sites) {
    const expected = EXPECTED_FILENAMES[key];
    for (const [mode, url] of [
      ['direct', `https://${host}${pagePath}`],
      ['proxy-host', `https://${encodeProxyHost(host)}${pagePath}`],
      ['proxy-path', `https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://${host}${pagePath}`],
    ] as [string, string][]) {
      total++;
      const watchdog = setTimeout(() => {
        console.error(`사이트 시험 제한시간 초과: ${key} ${mode}`);
        process.exit(1);
      }, 60_000);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-site-'));
      const b = await launch({
        extensions: exts,
        downloadDir: dir,
        hostRules: `MAP * 127.0.0.1:${PORT}`,
      });
      let name = '',
        err = '',
        files: string[] = [],
        correctContent = false;
      try {
        if (ALLOW) await seedAllowedSites(b);
        const p = await b.newPage(url);
        await sleep(1200);
        await b.click(p, '#site-dl');
        files = await waitForFile(dir, 10000);
        name = files.join(' | ');
        if (files.length === 1 && files[0]) correctContent = fs.readFileSync(path.join(dir, files[0])).equals(PDF);
      } catch (e) {
        err = (e as Error).message;
      }
      await b.close();
      fs.rmSync(dir, { recursive: true, force: true });
      clearTimeout(watchdog);
      const expectedName = !ALLOW && mode !== 'direct' ? 'download.pdf' : expected;
      const ok =
        !err &&
        files.length === 1 &&
        Boolean(expectedName) &&
        name.normalize('NFC') === expectedName?.normalize('NFC') &&
        correctContent;
      if (ok) pass++;
      console.log(
        `${ok ? 'PASS' : 'FAIL'}  ${(key + ' ' + mode).padEnd(26)} ${name || '(no file)'} ${err} ${ok ? '' : '(expected: ' + expectedName + ')'}`,
      );
    }
  }
  console.log(`\n${pass}/${total} passed (unified${ALLOW ? '' : ', no-allow'})`);
  server.close();
  process.exit(pass === total ? 0 : 1);
}
main();
