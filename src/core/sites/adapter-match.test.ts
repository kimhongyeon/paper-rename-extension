// 4.5(PLAN.md 10.3): 내장 어댑터와 어댑터 찾기. legacy 출처 판정(detectSource → detectSourceFromDocument)과
// 같은 legacy 출처 이름을 내는지 모든 논문 픽스처 × 주소 모양(바로·프록시 호스트·프록시 경로·불투명 프록시·모르는 주소)에서 견준다.
// 4.6: 살아 있는 legacy 함수가 어댑터를 부르게 되므로 4.6 시작 전에 얼려 둔 사본(tests/helpers/frozen-site-rules)과 견준다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileAdapter } from './adapter-validate';
import { buildAdapter } from './adapter-compile';
import {
  isOutsideDetailPages,
  isOutsideDetailReferrer,
  adapterFromDocument,
  findAdapter,
  isAdapterPage,
  legacySourceOf,
  matchAdapter,
} from './adapter-match';
import { BUILTIN_ADAPTERS, builtinAdapters, UNKNOWN_DETAIL_IDS } from './adapters';
import { SITES } from './registry';
import { frozen as legacy } from '../../../tests/helpers/frozen-site-rules';

function legacySource(url: string, doc?: Document): string {
  const source = legacy.detectSource(url);
  return source === 'unknown' && doc ? legacy.detectSourceFromDocument(doc, url) : source;
}

// e2e/sites.ts의 사이트 주소
const SITE_PAGES: Record<string, [string, string]> = {
  riss: ['www.riss.kr', '/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=abc'],
  kci: ['www.kci.go.kr', '/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART00001'],
  kiss: ['kiss.kstudy.com', '/Detail/Ar?key=3912345'],
  dbpia: ['www.dbpia.co.kr', '/journal/articleDetail?nodeId=NODE11111111'],
  earticle: ['www.earticle.net', '/Article/A412345'],
  scholar: ['scholar.kyobobook.co.kr', '/article/detail/4010012345'],
  koreascience: ['www.koreascience.kr', '/article/JAKO202412345678.page'],
  scienceon: ['scienceon.kisti.re.kr', '/srch/selectPORSrchArticle.do?cn=JAKO202412345678'],
  krm: ['www.krm.or.kr', '/krmts/search/detailview/research.html?dbGubun=SD&m201_id=10012345'],
  nanet: ['dl.nanet.go.kr', '/detail/KDMT1202112345'],
  nl: ['www.nl.go.kr', '/NL/contents/search.do?resultType=detail&cn=KINX2021123'],
  seoul: ['history.seoul.go.kr', '/archive/bbsctt/view.do?bbscttSn=2212200487'],
  dcollection: ['scholar.dcollection.net', '/srch/srchDetail/200000611177'],
};
const encodeProxyHost = (host: string) => `${host.replace(/\./g, '-')}-ssl.openlib.uos.ac.kr`;
function urlShapes(site: string): Array<[string, string]> {
  const page = SITE_PAGES[site];
  if (!page) return [['unknown', 'https://journal.example.org/article/view/1']];
  const [host, pagePath] = page;
  return [
    ['direct', `https://${host}${pagePath}`],
    ['proxy-host', `https://${encodeProxyHost(host)}${pagePath}`],
    ['proxy-path', `https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://${host}${pagePath}`],
    ['opaque', `https://lib.opaque-univ.ac.kr${pagePath}`],
    ['unknown', 'https://journal.example.org/article/view/1'],
  ];
}

const FIXTURE_DIRS = ['tests/fixtures/paper', 'tests/fixtures/standard', 'e2e/fixtures'];
const cases = FIXTURE_DIRS.flatMap((dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.html'))
    .map((name) => path.join(dir, name)),
).flatMap((file) =>
  urlShapes(path.basename(file, '.html').split('-')[0] as string).map(([shape, url]) => [file, shape, url] as const),
);

describe('내장 어댑터', () => {
  it('레지스트리의 사이트마다 어댑터가 하나씩, 도메인·종류가 같다(도메인 목록은 한 벌)', () => {
    expect(UNKNOWN_DETAIL_IDS).toEqual([]);
    expect(BUILTIN_ADAPTERS.map((a) => a.id).sort()).toEqual(SITES.map((s) => s.id).sort());
    for (const site of SITES) {
      const adapter = BUILTIN_ADAPTERS.find((a) => a.id === site.id)!;
      expect(adapter.domains).toEqual([...site.domains]);
      expect(adapter.kind).toBe(site.kind);
    }
  });
  it('모두 로더 검사를 통과하고 JSON으로 옮겨도 같다', () => {
    for (const spec of BUILTIN_ADAPTERS) {
      const result = compileAdapter(JSON.parse(JSON.stringify(spec)));
      expect(result.ok ? [] : result.errors, spec.id).toEqual([]);
    }
    expect(builtinAdapters()).toHaveLength(SITES.length);
  });
  it('국내 사이트는 ko, 구글 스칼라는 언어를 정하지 않는다', () => {
    const language = (id: string) => BUILTIN_ADAPTERS.find((a) => a.id === id)?.language;
    expect(['riss', 'kci', 'nanet', 'dcollection', 'heritage', 'e-minwon'].map(language)).toEqual(Array(6).fill('ko'));
    expect(language('google-scholar')).toBeUndefined();
  });
});

describe('어댑터 찾기 = legacy 출처 판정', () => {
  it.each(cases)('%s @ %s', (file, _shape, url) => {
    const html = fs.readFileSync(file, 'utf8');
    const doc = () => new DOMParser().parseFromString(html, 'text/html');
    expect(legacySourceOf(matchAdapter(url, doc()))).toBe(legacySource(url, doc()));
  });

  it.each([
    'https://www.riss.kr/',
    'https://dcollection.snu.ac.kr/srch/srchDetail/123',
    'https://lib.example.ac.kr/dcollection/view',
    'https://www.kci.go.kr/other/page',
    'https://www.kci.go.kr/kciportal/main.kci',
    'https://www-dbpia-co-kr.proxy.example.ac.kr/journal/articleDetail',
    'https://scholar.google.co.kr/scholar?q=x',
    'https://www.heritage.go.kr/x',
    'http://116.67.83.213/NEW_PDF/a.pdf',
    'not a url',
  ])('주소만: %s', (url) => {
    expect(legacySourceOf(matchAdapter(url))).toBe(legacySource(url));
  });

  it('legacy 출처 이름이 없는 등록 사이트도 어댑터를 찾는다(언어 등을 쓰려고)', () => {
    expect(findAdapter('https://dl.nanet.go.kr/detail/1')?.id).toBe('nanet');
    expect(findAdapter('https://scholar.google.de/scholar?q=x')?.id).toBe('google-scholar');
    expect(findAdapter('https://www.khs.go.kr/x')?.id).toBe('khs');
    expect(findAdapter('https://journal.example.org/x')).toBeUndefined();
    expect(matchAdapter('https://www.kci.go.kr/other/page')).toMatchObject({ by: 'registry', adapter: { id: 'kci' } });
  });

  it('문서의 흔적: 정규 주소, 경로 지문, 제목', () => {
    const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
    expect(
      adapterFromDocument(
        doc('<link rel="canonical" href="https://www.dbpia.co.kr/journal/articleDetail">'),
        'https://x.org/',
      )?.id,
    ).toBe('dbpia');
    expect(adapterFromDocument(doc('<title>x</title>'), 'https://lib.ac.kr/Detail/Ar')?.id).toBe('kiss');
    expect(adapterFromDocument(doc('<title>x</title>'), 'https://lib.ac.kr/detail/ar')).toBeUndefined();
    expect(adapterFromDocument(doc('<title>논문 - 한국학술지인용색인</title>'), 'https://lib.ac.kr/')?.id).toBe('kci');
  });
});

describe('isAdapterPage(4.6)', () => {
  const adapters = [
    buildAdapter({
      id: 'kci',
      kind: 'paper',
      domains: ['kci.go.kr'],
      legacySource: 'KCI',
      match: {
        urls: [{ host: 'kci\\.go\\.kr', path: '/kciportal/' }],
        paths: [{ re: '(?:^|/)kciportal/(?:ci|po)/', flags: '' }],
      },
      pages: { main: [{ pathIs: ['/kciportal/main.kci'] }], list: [{ path: 'SearList\\.kci$' }] },
    }),
    buildAdapter({
      id: 'riss',
      kind: 'paper',
      domains: ['riss.kr'],
      legacySource: 'RISS',
      pages: { list: [{ path: '^/search/search' }] },
    }),
  ];
  it('주소 규칙·경로 지문·등록 도메인으로 찾은 어댑터의 규칙', () => {
    expect(isAdapterPage('main', 'https://www.kci.go.kr/kciportal/MAIN.kci', undefined, adapters)).toBe(true);
    expect(
      isAdapterPage('list', 'https://lib.opaque.ac.kr/kciportal/po/x/poArtiSearList.kci', undefined, adapters),
    ).toBe(true);
    expect(isAdapterPage('list', 'https://www.riss.kr/search/Search.do', undefined, adapters)).toBe(true);
    expect(isAdapterPage('list', 'https://www.riss.kr/search/detail/DetailView.do', undefined, adapters)).toBe(false);
  });
  it('알려진 출처의 어댑터 규칙도 본다(불투명 프록시)', () => {
    expect(isAdapterPage('list', 'https://lib.opaque.ac.kr/search/Search.do', undefined, adapters)).toBe(false);
    expect(isAdapterPage('list', 'https://lib.opaque.ac.kr/search/Search.do', 'RISS', adapters)).toBe(true);
  });
  it('titleHints는 선택자 목록이어야 한다', () => {
    expect(compileAdapter({ id: 'x', kind: 'paper', domains: ['x.org'], titleHints: ['.title'] }).ok).toBe(true);
    expect(compileAdapter({ id: 'x', kind: 'paper', domains: ['x.org'], titleHints: '.title' }).ok).toBe(false);
  });
});

/** 상세 규칙(pages.detail)이 있는 내장 어댑터 */
const DETAIL_ADAPTERS: string[] = ['researchgate', 'academia'];

describe('isOutsideDetailPages(4.9)', () => {
  const site = buildAdapter({
    id: 'riss',
    kind: 'paper',
    domains: ['riss.kr'],
    match: { urls: [{ host: 'riss' }] },
    pages: { detail: [{ path: '^/publication/\\d+' }] },
  });
  const plain = buildAdapter({ id: 'riss', kind: 'paper', domains: ['riss.kr'], match: { urls: [{ host: 'riss' }] } });

  it('상세 규칙을 적은 사이트에서 상세가 아닌 화면만 참', () => {
    expect(isOutsideDetailPages('https://www.riss.kr/publication/123_x', [site])).toBe(false);
    expect(isOutsideDetailPages('https://www.riss.kr/publication/123_x/citations', [site])).toBe(false);
    expect(isOutsideDetailPages('https://www.riss.kr/profile/Some-Person', [site])).toBe(true);
    expect(isOutsideDetailPages('https://www.riss.kr/search/publication?q=x', [site])).toBe(true);
  });

  it('상세 규칙이 없는 사이트·모르는 사이트는 해당 없다', () => {
    expect(isOutsideDetailPages('https://www.riss.kr/profile/x', [plain])).toBe(false);
    expect(isOutsideDetailPages('https://journal.example.org/profile/x', [site])).toBe(false);
  });

  it('상세 규칙이 있는 내장 어댑터는 이 목록뿐이다(다른 사이트의 판정은 그대로)', () => {
    expect(
      builtinAdapters()
        .filter((adapter) => adapter.pages.detail?.length)
        .map((adapter) => adapter.id),
    ).toEqual(DETAIL_ADAPTERS);
  });
});

describe('isOutsideDetailReferrer(4.10)', () => {
  it('상세 아닌 화면의 전체 주소는 밖이다', () => {
    expect(isOutsideDetailReferrer('https://independent.academia.edu/MiraHalden')).toBe(true);
    expect(isOutsideDetailReferrer('https://www.researchgate.net/profile/Some-Person')).toBe(true);
    expect(isOutsideDetailReferrer('https://www.academia.edu/150000001/x')).toBe(false);
  });

  it('출처만 남은 referrer는 그 호스트가 어떤 상세 규칙에도 맞을 수 없을 때만 밖이다', () => {
    expect(isOutsideDetailReferrer('https://independent.academia.edu/')).toBe(true);
    expect(isOutsideDetailReferrer('https://www.academia.edu/')).toBe(false);
    expect(isOutsideDetailReferrer('https://www.researchgate.net/')).toBe(false);
  });

  it('상세 규칙이 없는 사이트·모르는 사이트·빈 값은 해당 없다', () => {
    expect(isOutsideDetailReferrer('https://www.krm.or.kr/krmts/viewer/view.html')).toBe(false);
    expect(isOutsideDetailReferrer('https://journal.example.org/')).toBe(false);
    expect(isOutsideDetailReferrer('')).toBe(false);
  });
});
it('해석할 수 없는 주소와 대상 주소가 사라진 태그는 매칭하지 않는다', () => {
  const doc = new DOMParser().parseFromString(
    '<link rel="canonical"><form action="https://example.org/">',
    'text/html',
  );
  expect(adapterFromDocument(doc, 'bad')).toBeUndefined();
  const form = doc.querySelector('form')!;
  const nodes = doc.querySelectorAll('form');
  form.removeAttribute('action');
  doc.querySelectorAll = () => nodes;
  expect(adapterFromDocument(doc, 'bad')).toBeUndefined();
  expect(isAdapterPage('main', 'bad')).toBe(false);
  expect(isOutsideDetailPages('bad')).toBe(false);
  expect(isAdapterPage('main', 'data:')).toBe(false);
});
