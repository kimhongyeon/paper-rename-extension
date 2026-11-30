import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { registeredMatchPatterns, siteForHost } from '../../../src/core/sites/registry';
import {
  isAcademicSite,
  isAllowedProxyUrl,
  isRegisteredSiteUrl,
  isReportSite,
  looksLikeAcademicSite,
  looksLikeReportSite,
  normalizeAllowedSites,
  parseAllowedOrigin,
  setAllowedSites,
} from '../../../src/core/sites/site-policy';

describe('registry', () => {
  it('도메인 자신과 하위 도메인만 해당한다', () => {
    expect(siteForHost('www.riss.kr')?.id).toBe('riss');
    expect(siteForHost('riss.kr')?.id).toBe('riss');
    expect(siteForHost('www.e-minwon.go.kr')?.kind).toBe('report');
    expect(siteForHost('riss.kr.evil.com')).toBeUndefined();
    expect(siteForHost('evilriss.kr')).toBeUndefined();
    expect(siteForHost('scholar.google.co.kr')?.id).toBe('google-scholar');
    expect(siteForHost('scholar.google.evil')).toBeUndefined();
    expect(siteForHost('dcollection.snu.ac.kr')).toBeUndefined();
    expect(siteForHost('scholar.dcollection.net')?.id).toBe('dcollection');
  });
});

describe('엄격한 판정 — 유사 호스트 공격(PLAN.md S1)', () => {
  it.each([
    'https://heritage.go.kr.evil.com/',
    'https://heritage-go-kr.evil.com/',
    'https://evil.com/p?url=https%3A%2F%2Fwww.heritage.go.kr%2F',
    'https://evil.com/https://www.nrich.go.kr/x',
  ])('isReportSite(%s)는 거짓', (url) => {
    expect(isReportSite(url)).toBe(false);
  });

  it.each([
    'https://riss.kr.evil.com/x',
    'https://dcollection.evil.com/',
    'https://evil-riss-kr.com/',
    'https://evil.com/?url=https://www.riss.kr/',
    'https://evil.com/https://www.riss.kr/',
  ])('isAcademicSite(%s)는 거짓', (url) => {
    expect(isAcademicSite(url)).toBe(false);
  });

  it('등록 사이트와 그 blob 주소는 참', () => {
    expect(isAcademicSite('https://www.kci.go.kr/kciportal/x')).toBe(true);
    expect(isAcademicSite('blob:https://www.riss.kr/abc')).toBe(true);
    expect(isReportSite('https://portal.nrich.go.kr/x')).toBe(true);
    expect(isReportSite('blob:https://www.e-minwon.go.kr/abc')).toBe(true);
  });

  it('보고서 사이트는 학술 사이트가 아니다', () => {
    expect(isAcademicSite('https://www.heritage.go.kr/a.pdf')).toBe(false);
  });

  it('느슨한 판정은 원본처럼 유사 호스트도 알아본다(손을 떼는 판단용)', () => {
    expect(looksLikeReportSite('https://heritage-go-kr.evil.com/')).toBe(true);
    expect(looksLikeAcademicSite('https://riss.kr.evil.com/x')).toBe(true);
  });
});

describe('허용한 프록시', () => {
  it('하이픈 호스트를 정확한 등록 도메인으로 푼다(하이픈 도메인 포함)', () => {
    setAllowedSites([{ origin: 'https://*.proxy.univ.ac.kr', kind: 'proxy' }]);
    expect(isAcademicSite('https://www-riss-kr-ssl.proxy.univ.ac.kr/a')).toBe(true);
    expect(isAcademicSite('https://riss-kr.proxy.univ.ac.kr/a')).toBe(true);
    expect(isReportSite('https://www-e-minwon-go-kr.proxy.univ.ac.kr/a')).toBe(true);
    expect(isAcademicSite('https://evil-com.proxy.univ.ac.kr/a')).toBe(false);
    expect(isAcademicSite('https://riss-kr-evil.proxy.univ.ac.kr/a')).toBe(false);
  });

  it('허용한 프록시에서만 URL 파라미터·경로에 박힌 주소를 푼다', () => {
    setAllowedSites([{ origin: 'https://libproxy.univ.ac.kr', kind: 'proxy' }]);
    expect(isAcademicSite('https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.dbpia.co.kr/journal')).toBe(true);
    expect(isAcademicSite('https://libproxy.univ.ac.kr/login?url=https%3A%2F%2Fwww.kci.go.kr%2F')).toBe(true);
    expect(isAcademicSite('https://other.univ.ac.kr/_Lib_Proxy_Url/https://www.dbpia.co.kr/journal')).toBe(false);
    // 감싼 주소가 다시 유사 호스트면 거짓
    expect(isAcademicSite('https://libproxy.univ.ac.kr/login?url=https://riss.kr.evil.com/')).toBe(false);
  });

  it('스킴이 다르면 해당하지 않는다', () => {
    setAllowedSites([{ origin: 'https://*.proxy.univ.ac.kr', kind: 'proxy' }]);
    expect(isAcademicSite('http://riss-kr.proxy.univ.ac.kr/a')).toBe(false);
  });

  it('isAllowedProxyUrl', () => {
    setAllowedSites([{ origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' }]);
    expect(isAllowedProxyUrl('https://www-riss-kr-ssl.openlib.uos.ac.kr/x')).toBe(true);
    expect(isAllowedProxyUrl('https://www.riss.kr/x')).toBe(false);
  });

  it('허용한 일반 사이트는 학술 사이트로 본다', () => {
    setAllowedSites([{ origin: 'https://dcollection.uos.ac.kr', kind: 'site' }]);
    expect(isAcademicSite('https://dcollection.uos.ac.kr/x')).toBe(true);
    expect(isAcademicSite('https://sub.dcollection.uos.ac.kr/x')).toBe(false);
    expect(isReportSite('https://dcollection.uos.ac.kr/x')).toBe(false);
  });
});

describe('허용 목록 형식', () => {
  it('parseAllowedOrigin', () => {
    expect(parseAllowedOrigin('https://*.openlib.uos.ac.kr')).toEqual({
      scheme: 'https:',
      host: 'openlib.uos.ac.kr',
      wildcard: true,
    });
    expect(parseAllowedOrigin('http://lib.x.ac.kr/')).toEqual({
      scheme: 'http:',
      host: 'lib.x.ac.kr',
      wildcard: false,
    });
    for (const bad of [
      '',
      'lib.x.ac.kr',
      'https://*',
      'https://*.kr.',
      'ftp://x.ac.kr',
      'https://x.ac.kr/path',
      'https://localhost',
      'https://a..b',
    ])
      expect(parseAllowedOrigin(bad), bad).toBeNull();
  });

  it('normalizeAllowedSites는 올바른 항목만 남긴다', () => {
    expect(
      normalizeAllowedSites([
        { origin: 'https://*.a.ac.kr', kind: 'proxy' },
        { origin: 'https://b.ac.kr', kind: 'site' },
        { origin: 'https://c.ac.kr', kind: 'other' },
        { origin: 'nope', kind: 'site' },
        null,
        'x',
      ]),
    ).toEqual([
      { origin: 'https://*.a.ac.kr', kind: 'proxy' },
      { origin: 'https://b.ac.kr', kind: 'site' },
    ]);
    expect(normalizeAllowedSites('x')).toEqual([]);
  });
});

describe('isRegisteredSiteUrl', () => {
  it('등록 사이트(와 그 blob)만 참이고 프록시는 풀지 않는다', () => {
    expect(isRegisteredSiteUrl('https://www.riss.kr/x')).toBe(true);
    expect(isRegisteredSiteUrl('blob:https://www.heritage.go.kr/x')).toBe(true);
    setAllowedSites([{ origin: 'https://*.proxy.univ.ac.kr', kind: 'proxy' }]);
    expect(isRegisteredSiteUrl('https://riss-kr.proxy.univ.ac.kr/x')).toBe(false);
    expect(isRegisteredSiteUrl('not a url')).toBe(false);
  });
});

describe('HTTP·IP 주소 (2.7, PLAN.md S5)', () => {
  it('등록 사이트는 HTTPS 주소만 해당한다', () => {
    expect(isAcademicSite('https://www.kci.go.kr/a')).toBe(true);
    expect(isAcademicSite('http://www.kci.go.kr/a')).toBe(false);
    expect(isReportSite('http://www.heritage.go.kr/a')).toBe(false);
    expect(isReportSite('http://www.e-minwon.go.kr/a')).toBe(false);
    expect(isRegisteredSiteUrl('http://www.dbpia.co.kr/a')).toBe(false);
  });

  it('HTTPS로 넘겨 주지 않는 호스트는 정확한 호스트만 HTTP로도 받는다', () => {
    expect(isAcademicSite('http://www.riss.kr/search/detail/DetailView.do')).toBe(true);
    expect(isReportSite('http://portal.nrich.go.kr/kor/originalUsrView.do')).toBe(true);
    // 같은 사이트라도 예외 목록에 없는 하위 호스트는 HTTP로 받지 않는다
    expect(isAcademicSite('http://evil.riss.kr/a')).toBe(false);
    expect(isReportSite('http://www.nrich.go.kr/a')).toBe(false);
  });

  it('보고서 PDF 파일 서버 IP는 HTTP 다운로드 주소로만 인식한다', () => {
    const pdf = 'http://116.67.83.213/NEW_PDF/경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf';
    expect(isReportSite(pdf)).toBe(true);
    expect(isReportSite('https://116.67.83.213/NEW_PDF/a.pdf')).toBe(false);
    expect(isReportSite('http://116.67.83.214/NEW_PDF/a.pdf')).toBe(false);
    expect(isReportSite('http://x.116.67.83.213/a.pdf')).toBe(false);
  });

  it('기본이 아닌 포트는 등록 사이트로 보지 않는다', () => {
    expect(isAcademicSite('https://www.kci.go.kr:8443/a')).toBe(false);
    expect(isReportSite('http://116.67.83.213:8080/a.pdf')).toBe(false);
  });

  it('느슨한 판정(팝업 표시·논문 쪽 양보)은 그대로다', () => {
    expect(looksLikeReportSite('http://116.67.83.213/a.pdf')).toBe(true);
    expect(looksLikeReportSite('http://www.heritage.go.kr/a')).toBe(true);
  });
});

describe('registeredMatchPatterns (2.10, PLAN.md S8.1)', () => {
  // 기대값은 scripts/expected-registered-patterns.json에 손으로 관리한다(check:build도 같은 파일과 비교한다).
  // 등록 사이트를 바꾸면 설치 경고가 바뀌므로, 이 파일도 의도적으로 함께 고쳐야 한다.
  it('스냅샷과 정확히 같다', () => {
    const expected = JSON.parse(fs.readFileSync('scripts/expected-registered-patterns.json', 'utf8'));
    expect(registeredMatchPatterns()).toEqual(expected);
  });

  it('HTTPS만 넣고, HTTP는 예외 호스트만, 페이지가 없는 항목은 넣지 않는다', () => {
    const patterns = registeredMatchPatterns();
    expect(patterns.filter((p) => p.startsWith('http://')).sort()).toEqual([
      'http://portal.nrich.go.kr/*',
      'http://riss.kr/*',
      'http://www.riss.kr/*',
    ]);
    expect(patterns.some((p) => p.includes('116.67.83.213'))).toBe(false);
    expect(patterns.some((p) => p.includes('nihc.go.kr') || p.includes('gogung.go.kr'))).toBe(false);
    expect(patterns.some((p) => /^\*:|\/\/\*\/|<all_urls>/.test(p))).toBe(false);
  });
});
