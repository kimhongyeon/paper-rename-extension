// 4.6(PLAN.md 10.3): 국내 사이트를 어댑터로 옮기는 동안 사이트 판정이 4.6 전과 같은가.
// 기준은 4.6 시작 전에 얼려 둔 사본(tests/helpers/legacy-site-rules). 살아 있는 함수(legacy metadata)는 어댑터를 부른다.
// - 첫 화면(isAcademicMainPage)·목록 화면(isAcademicListPage): 사이트마다 첫 화면·목록·상세 경로를 바로·프록시 호스트·프록시 경로로,
//   그리고 모르는 호스트의 공통 첫 화면 경로와 불투명 프록시의 KCI 목록 경로.
// - 출처 판정(detectSource)
// - 휴리스틱 제목(extractTitle): 모든 논문 픽스처 × 출처 이름
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractTitle } from '../../../src/core/extract/heuristic/fallback';
import * as metadata from '../../../src/legacy/paper/metadata';
import { frozen } from '../../helpers/legacy-site-rules';

const live = metadata as unknown as {
  isAcademicMainPage(url: string): boolean;
  isAcademicListPage(url: string, source?: string): boolean;
  detectSource(url: string): string;
};

const HOST_PATHS: Record<string, [string, string[]]> = {
  riss: [
    'www.riss.kr',
    ['/', '/index.do', '/search/Search.do?query=x', '/search/result.do', '/search/detail/DetailView.do?control_no=1'],
  ],
  kci: [
    'www.kci.go.kr',
    [
      '/',
      '/kciportal/main.kci',
      '/kciportal/land.kci',
      '/kciportal/po/search/poArtiSearList.kci',
      '/kciportal/ci/sereArticleSearch/ciSereArtiList.kci',
      '/kciportal/po/search/poCiSereSearch.kci',
      '/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?x=1',
      '/other/page',
    ],
  ],
  kiss: ['kiss.kstudy.com', ['/', '/index', '/index.do', '/Detail/Ar?key=1', '/search/list']],
  dbpia: ['www.dbpia.co.kr', ['/', '/index.do', '/search/topSearch?q=x', '/journal/articleDetail?nodeId=1']],
  earticle: ['www.earticle.net', ['/', '/index.html', '/Article/A1234', '/Search/Result']],
  scholar: ['scholar.kyobobook.co.kr', ['/', '/main.ink', '/article/detail/1']],
  koreascience: ['www.koreascience.kr', ['/', '/index.html', '/article/JAKO202412345678.page']],
  scienceon: ['scienceon.kisti.re.kr', ['/', '/main/mainForm.do', '/srch/selectPORSrchArticle.do?cn=1']],
  krm: ['www.krm.or.kr', ['/', '/krmts/search/detailview/research.html?x=1']],
  nanet: ['dl.nanet.go.kr', ['/', '/main.do', '/detail/KDMT1']],
  nl: ['www.nl.go.kr', ['/', '/NL/contents/search.do?cn=1']],
  seoul: ['history.seoul.go.kr', ['/', '/archive/bbsctt/view.do?bbscttSn=1']],
  dcollection: ['scholar.dcollection.net', ['/', '/search', '/search/result', '/srch/srchDetail/200000611177']],
  dcollectionUniv: ['dcollection.snu.ac.kr', ['/', '/search/list', '/srch/srchDetail/1']],
  google: ['scholar.google.co.kr', ['/', '/schhp', '/scholar?q=x', '/citations']],
  unknown: ['journal.example.org', ['/', '/index.html', '/index.do', '/main.do', '/article/1']],
};
const encodeProxyHost = (host: string) => `${host.replace(/\./g, '-')}-ssl.openlib.uos.ac.kr`;
const URLS = Object.values(HOST_PATHS).flatMap(([host, paths]) =>
  paths.flatMap((p) => [
    `https://${host}${p}`,
    `https://${encodeProxyHost(host)}${p}`,
    `https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://${host}${p}`,
  ]),
);
// 불투명 프록시: 호스트로 사이트를 알 수 없다. KCI 목록은 legacy가 경로만으로 목록이라 봤다.
URLS.push(
  'https://lib.opaque-univ.ac.kr/kciportal/po/search/poArtiSearList.kci',
  'https://lib.opaque-univ.ac.kr/search/Search.do',
  'https://lib.opaque-univ.ac.kr/',
);
const KNOWN_SOURCES = [undefined, 'RISS', 'KCI', 'DBpia', 'dCollection', 'unknown'];

describe('첫 화면·목록 화면·출처 판정이 4.6 전과 같다', () => {
  it.each(URLS)('%s', (url) => {
    expect(live.isAcademicMainPage(url)).toBe(frozen.isAcademicMainPage(url));
    for (const source of KNOWN_SOURCES) {
      expect(live.isAcademicListPage(url, source), String(source)).toBe(frozen.isAcademicListPage(url, source));
    }
    expect(live.detectSource(url)).toBe(frozen.detectSource(url));
  });
});

const FIXTURE_DIRS = ['tests/fixtures/paper', 'tests/fixtures/standard', 'e2e/fixtures'];
const files = FIXTURE_DIRS.flatMap((dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.html'))
    .map((name) => path.join(dir, name)),
);
const SOURCES = [
  'RISS',
  'KCI',
  'KISS',
  'DBpia',
  'eArticle',
  '교보 스콜라',
  'KoreaScience',
  'ScienceON',
  'KRM',
  'dCollection',
  '서울역사',
  'unknown',
];

describe('휴리스틱 제목이 4.6 전과 같다', () => {
  it.each(files)('%s', (file) => {
    const html = fs.readFileSync(file, 'utf8');
    for (const source of SOURCES) {
      const doc = () => new DOMParser().parseFromString(html, 'text/html');
      expect(extractTitle(doc(), source), source).toEqual(frozen.extractTitle(doc(), source));
    }
  });
});
