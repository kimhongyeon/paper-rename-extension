// 2.10(PLAN.md S8.3): 팝업 사이트 탭의 상태와 허용할 출처.
import { describe, expect, it } from 'vitest';
import { proxyOriginFor, siteAccessFor, siteOriginFor } from './site-access';
import type { AllowedSite } from '../sites/site-policy';

const PROXY: AllowedSite = { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' };
const SITE: AllowedSite = { origin: 'https://journal.example.org', kind: 'site' };
const all = () => true;
const none = () => false;

describe('허용할 출처', () => {
  it('현재 호스트', () => {
    expect(siteOriginFor('https://Journal.Example.org/a?b=1')).toBe('https://journal.example.org');
    expect(siteOriginFor('http://lib.x.ac.kr/a')).toBe('http://lib.x.ac.kr');
    expect(siteOriginFor('https://localhost/a')).toBeNull();
    expect(siteOriginFor('https://x.example.org:8443/a')).toBeNull();
    expect(siteOriginFor('chrome://settings')).toBeNull();
  });

  it('학교 프록시: 첫 이름표를 뗀 도메인 전체, 너무 넓으면 없음', () => {
    expect(proxyOriginFor('https://www-riss-kr.openlib.uos.ac.kr/a')).toBe('https://*.openlib.uos.ac.kr');
    // 대학 도메인 하나(univ.ac.kr) 전체는 허용 단위다. ac.kr 전체(lib.ac.kr → *.ac.kr)는 너무 넓다.
    expect(proxyOriginFor('https://libproxy.univ.ac.kr/a')).toBe('https://*.univ.ac.kr');
    expect(proxyOriginFor('https://journal.example.org/a')).toBe('https://*.example.org');
    expect(proxyOriginFor('https://example.org/a')).toBeNull();
    expect(proxyOriginFor('https://lib.ac.kr/a')).toBeNull();
  });
});

describe('siteAccessFor', () => {
  it('웹 페이지가 아니면 unsupported', () => {
    expect(siteAccessFor('chrome://newtab/', [], all).state).toBe('unsupported');
    expect(siteAccessFor(undefined, [], all).state).toBe('unsupported');
  });

  it('등록 사이트면 registered', () => {
    expect(siteAccessFor('https://www.kci.go.kr/a', [], none).state).toBe('registered');
    expect(siteAccessFor('https://www.heritage.go.kr/a', [], none).state).toBe('registered');
  });

  it('허용 목록과 이 기기의 권한으로 allowed / needs-device-permission / not-allowed', () => {
    const proxyUrl = 'https://www-riss-kr.openlib.uos.ac.kr/search';
    expect(siteAccessFor(proxyUrl, [SITE, PROXY], all)).toMatchObject({ state: 'allowed', entry: PROXY });
    expect(siteAccessFor(proxyUrl, [SITE, PROXY], none)).toMatchObject({
      state: 'needs-device-permission',
      entry: PROXY,
    });
    expect(siteAccessFor('https://other.example.net/a', [SITE, PROXY], all)).toMatchObject({
      state: 'not-allowed',
      siteOrigin: 'https://other.example.net',
      proxyOrigin: 'https://*.example.net',
    });
  });

  it('HTTP와 HTTPS는 다른 출처다', () => {
    expect(siteAccessFor('http://journal.example.org/a', [SITE], all).state).toBe('not-allowed');
  });
});

it('주소가 없거나 별도 포트가 있으면 프록시 범위를 제안하지 않는다', () => {
  expect(proxyOriginFor(undefined)).toBeNull();
  expect(proxyOriginFor('https://www.example.edu:8888/')).toBeNull();
});
