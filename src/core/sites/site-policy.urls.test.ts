import { detectSource } from './paper-source';
import assert from 'node:assert/strict';
import { it } from 'vitest';
import * as sitePolicy from './site-policy';

it('isAcademicSite accurately filters domestic academic URLs', () => {
  assert.ok(sitePolicy.isAcademicSite('https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE00832805'));
  assert.ok(sitePolicy.isAcademicSite('https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1'));
  assert.ok(sitePolicy.isAcademicSite('https://scholar.google.co.kr/scholar?hl=ko&q=test'));
  assert.ok(sitePolicy.isAcademicSite('blob:https://scienceon.kisti.re.kr/64f0d0aa-8b57-4d5f-a1d6-a5da2a0e2c0a'));

  // Non-academic sites should return false
  assert.ok(!sitePolicy.isAcademicSite('https://www.naver.com/'));
  assert.ok(
    !sitePolicy.isAcademicSite('https://news.naver.com/main/read.nhn?mode=LSD&mid=shm&sid1=105&oid=001&aid=00000001'),
  );
  assert.ok(!sitePolicy.isAcademicSite('https://www.google.com/search?q=test'));
  assert.ok(!sitePolicy.isAcademicSite('https://example.com/downloads/scienceon-report.pdf'));
});

it('isAcademicSite accepts a university proxy and dCollection only after the user allows them', () => {
  const proxied = 'https://dbpia-co-kr-ssl.openlib.uos.ac.kr/journal/articleDetail?nodeId=NODE00832805';
  const dcollection = 'https://dcollection.uos.ac.kr/jsp/common/DcResultDownload.jsp?id=123';
  // 허용하지 않은 경우: 엄격한 판정은 거부하고, 느슨한 판정(손을 떼는 판단용)은 원본처럼 알아본다.
  assert.ok(!sitePolicy.isAcademicSite(proxied));
  assert.ok(!sitePolicy.isAcademicSite(dcollection));
  assert.ok(sitePolicy.looksLikeAcademicSite(proxied));
  assert.ok(sitePolicy.looksLikeAcademicSite(dcollection));
  // 허용한 경우: 원본과 같은 결과.
  sitePolicy.setAllowedSites([
    { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
    { origin: 'https://dcollection.uos.ac.kr', kind: 'site' },
  ]);
  try {
    assert.ok(sitePolicy.isAcademicSite(proxied));
    assert.ok(sitePolicy.isAcademicSite(dcollection));
  } finally {
    sitePolicy.setAllowedSites([]);
  }
});

it('sitePolicy.looksLikeReportSite returns true for blacklisted domains', () => {
  assert.ok(sitePolicy.looksLikeReportSite('https://portal.nrich.go.kr/page'));
  assert.ok(sitePolicy.looksLikeReportSite('https://www.heritage.go.kr/download/file'));
  assert.ok(sitePolicy.looksLikeReportSite('https://www.e-minwon.go.kr/download/file'));
  assert.ok(sitePolicy.looksLikeReportSite('http://116.67.83.213/report/file.pdf'));
  assert.ok(sitePolicy.looksLikeReportSite('https://www.cihc.or.kr/kor/22/archive/01'));
  assert.ok(sitePolicy.looksLikeReportSite('https://www.iha.go.kr/service/search_all_item_view.nihc'));
  assert.ok(sitePolicy.looksLikeReportSite('https://digital.khs.go.kr/report/detail'));
  assert.ok(!sitePolicy.looksLikeReportSite('https://www.riss.kr/search/detail/DetailView.do'));
});

// 2.1(PLAN.md S1): 프록시는 사용자가 허용했을 때만 푼다. 원본 단언은 "허용한 경우"로 옮겼다.
it('sitePolicy.isAcademicSite recognizes university proxy hosts', () => {
  const urls = [
    'https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/123',
    'https://riss-kr.proxy.univ.ac.kr/search/detail/DetailView.do',
    'https://proxy.univ.ac.kr/login?url=https://www.riss.kr/search/detail/DetailView.do',
  ];
  for (const url of urls) assert.ok(!sitePolicy.isAcademicSite(url), `허용 전: ${url}`);
  sitePolicy.setAllowedSites([
    { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
    { origin: 'https://*.proxy.univ.ac.kr', kind: 'proxy' },
    { origin: 'https://proxy.univ.ac.kr', kind: 'proxy' },
  ]);
  try {
    for (const url of urls) assert.ok(sitePolicy.isAcademicSite(url), `허용 후: ${url}`);
    assert.ok(!sitePolicy.isAcademicSite('https://www.example.com/download/paper.pdf'));
  } finally {
    sitePolicy.setAllowedSites([]);
  }
});

it('isAcademicSite keeps proxies in and everyday sites out', () => {
  assert.ok(sitePolicy.isAcademicSite('https://www.riss.kr/search/detail/DetailView.do'));
  const proxies = [
    'https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/1',
    'https://www-dbpia-co-kr.eproxy.yonsei.ac.kr/journal/articleDetail?nodeId=1',
    'https://lib.example.ac.kr/login?url=https://www.riss.kr/index.do',
  ];
  for (const url of proxies) assert.ok(!sitePolicy.isAcademicSite(url), `허용 전: ${url}`);
  sitePolicy.setAllowedSites([
    { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
    { origin: 'https://*.eproxy.yonsei.ac.kr', kind: 'proxy' },
    { origin: 'https://lib.example.ac.kr', kind: 'proxy' },
  ]);
  try {
    for (const url of proxies) assert.ok(sitePolicy.isAcademicSite(url), `허용 후: ${url}`);
    assert.ok(!sitePolicy.isAcademicSite('https://www.naver.com/'));
    assert.ok(!sitePolicy.isAcademicSite('https://mail.google.com/mail/u/0/'));
    assert.ok(!sitePolicy.isAcademicSite('https://github.com/lzpxilfe/paper-rename-extension'));
    assert.ok(!sitePolicy.isAcademicSite('https://example.com/docs/riss-guide.pdf'));
  } finally {
    sitePolicy.setAllowedSites([]);
  }
});

it('normalization is shared across source-specific parsers and site classification', () => {
  const proxied = [
    'https://www-kci-go-kr-ssl.proxy.any.edu/kciportal/ci/article?artiId=1',
    'https://gateway.other.edu/route?url=https%3A%2F%2Fwww.kci.go.kr%2Fkciportal%2Fci%2Farticle%3FartiId%3D1',
  ];
  const blob = 'blob:https://www-riss-kr-ssl.any-school.edu/id';
  for (const url of proxied) {
    assert.equal(detectSource(url), 'KCI');
    assert.equal(sitePolicy.isAcademicSite(url), false, `허용 전: ${url}`);
    assert.equal(sitePolicy.looksLikeAcademicSite(url), true);
  }
  assert.equal(detectSource('https://krm-or-kr.proxy.any.edu/article'), 'KRM');
  assert.equal(sitePolicy.isAcademicSite(blob), false);
  sitePolicy.setAllowedSites([
    { origin: 'https://*.proxy.any.edu', kind: 'proxy' },
    { origin: 'https://gateway.other.edu', kind: 'proxy' },
    { origin: 'https://*.any-school.edu', kind: 'proxy' },
  ]);
  try {
    for (const url of proxied) assert.equal(sitePolicy.isAcademicSite(url), true, `허용 후: ${url}`);
    assert.equal(sitePolicy.isAcademicSite(blob), true);
  } finally {
    sitePolicy.setAllowedSites([]);
  }
  assert.equal(sitePolicy.isAcademicSite('https://example.org/search?q=https://www.riss.kr/'), false);
  assert.equal(sitePolicy.isAcademicSite('https://example.org/download/scienceon-report.pdf'), false);
});

it('report scope follows blob, wrapped URLs and university proxies', () => {
  const blob = 'blob:https://www.e-minwon.go.kr/id';
  const proxied = [
    'https://e-minwon-go-kr-ssl.proxy.any.edu/file',
    'https://proxy.other.edu/route?url=https%3A%2F%2Fportal.nrich.go.kr%2Ffile',
  ];
  assert.equal(sitePolicy.isReportSite(blob), true);
  assert.equal(sitePolicy.isAcademicSite(blob), false);
  for (const url of proxied) {
    assert.equal(sitePolicy.isReportSite(url), false, `허용 전: ${url}`);
    assert.equal(sitePolicy.looksLikeReportSite(url), true, url);
    assert.equal(sitePolicy.isAcademicSite(url), false, url);
  }
  sitePolicy.setAllowedSites([
    { origin: 'https://*.proxy.any.edu', kind: 'proxy' },
    { origin: 'https://proxy.other.edu', kind: 'proxy' },
  ]);
  try {
    for (const url of proxied) {
      assert.equal(sitePolicy.isReportSite(url), true, `허용 후: ${url}`);
      assert.equal(sitePolicy.isAcademicSite(url), false, url);
    }
  } finally {
    sitePolicy.setAllowedSites([]);
  }
});
it('잘못된 주소와 너무 깊은 프록시 주소는 후보에서 뺀다', () => {
  assert.equal(sitePolicy.academicSourceUrl(null), '');
  assert.deepEqual(sitePolicy.allowedSitePatterns('invalid'), []);
  assert.deepEqual(sitePolicy.trustedCandidates('file:///a'), []);
  const sites = [{ origin: 'https://*.proxy.example.org', kind: 'proxy' as const }];
  const url = 'https://a.riss-kr.proxy.example.org/?url=%25gg';
  for (const candidates of [sitePolicy.urlCandidates, (s: string) => sitePolicy.trustedCandidates(s, sites)]) {
    assert.deepEqual(candidates('blob:blob:blob:blob:https://riss.kr/'), []);
    assert.deepEqual(
      candidates(url).map((u) => u.href),
      [url],
    );
  }
});
