// 4.13(PLAN.md 10.6): 학교 프록시 알아보기. 이 주소를 프록시(kind 'proxy')로 허용하면 런타임이 등록 사이트의 주소로 푸는가.
// e2e로 확인한 것(2026-12-03): 하이픈 호스트와 경로에 원래 주소를 담는 프록시는 kind가 'site'면 이름이 바뀌지 않는다.
// 불투명 프록시(원래 주소가 드러나지 않음)는 kind와 상관없이 화면·경로 흔적으로 동작해 알아볼 필요가 없다.
import { describe, expect, it } from 'vitest';
import { isKnownAcademicSite, isReportSite, setAllowedSites } from './site-policy';
import { proxyAllowHint } from './proxy-hint';

const SHAPES: Array<[string, string, string]> = [
  ['https://www-riss-kr-ssl.openlib.uos.ac.kr/search/Search.do?query=x', 'https://*.openlib.uos.ac.kr', 'riss'],
  ['https://www-kci-go-kr.openlib.uos.ac.kr/kciportal/ci/x', 'https://*.openlib.uos.ac.kr', 'kci'],
  [
    'https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.krm.or.kr/krmts/search/detailview/research.html?m201_id=1',
    'https://libproxy.univ.ac.kr',
    'krm',
  ],
  [
    'https://proxy.library.example.edu/login?url=https://scholar.google.com/scholar?q=x',
    'https://proxy.library.example.edu',
    'google-scholar',
  ],
  [
    'https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.heritage.go.kr/x',
    'https://libproxy.univ.ac.kr',
    'heritage',
  ],
  ['http://www-riss-kr.lib.school.ac.kr/x', 'http://*.lib.school.ac.kr', 'riss'],
];

describe('프록시 알아보기', () => {
  it.each(SHAPES)('%s → %s (%s)', (url, origin, target) => {
    expect(proxyAllowHint(url)).toMatchObject({ origin, target });
  });

  it.each(SHAPES)('권하는 항목을 허용하면 런타임이 그 주소를 등록 사이트로 푼다: %s', (url, origin) => {
    setAllowedSites([]);
    const before = isKnownAcademicSite(url) || isReportSite(url);
    setAllowedSites([{ origin, kind: 'proxy' }]);
    expect([before, isKnownAcademicSite(url) || isReportSite(url)]).toEqual([false, true]);
    setAllowedSites([{ origin, kind: 'site' }]);
    expect(isKnownAcademicSite(url) || isReportSite(url)).toBe(false);
  });

  it.each([
    ['등록 사이트 자체', 'https://www.riss.kr/search/detail/DetailView.do'],
    ['모르는 학술지', 'https://journal.example.org/article/1'],
    ['등록 사이트를 담지 않은 하이픈 호스트', 'https://www-example-com.openlib.uos.ac.kr/x'],
    ['등록하지 않은 사이트를 담은 url 파라미터', 'https://proxy.example.edu/login?url=https://journal.example.org/x'],
    ['포트가 붙은 주소', 'https://libproxy.univ.ac.kr:8443/_Lib_Proxy_Url/https://www.riss.kr/x'],
    ['불투명 프록시', 'https://lib.opaque-univ.ac.kr/search/detail/DetailView.do?control_no=1'],
    ['웹 주소가 아님', 'chrome://extensions'],
  ])('%s: 알아보지 않는다', (_name, url) => {
    expect(proxyAllowHint(url)).toBeNull();
  });

  it('모듈의 허용 목록을 바꾸지 않는다', () => {
    setAllowedSites([]);
    proxyAllowHint(SHAPES[0]![0]);
    expect(isKnownAcademicSite(SHAPES[0]![0])).toBe(false);
  });
});

it('등록 도메인이 없는 파일 서버는 식별자를 대신 표시한다', () => {
  expect(proxyAllowHint(undefined)).toBeNull();
  expect(
    proxyAllowHint(
      'https://gateway.example.edu/route?url=' + encodeURIComponent('http://116.67.83.213/NEW_PDF/file.pdf'),
    ),
  ).toMatchObject({ target: 'heritage-files', targetDomain: 'heritage-files' });
});
