import { describe, expect, it } from 'vitest';
import { frameUrlForMatching, isReportFrameUrl } from '../../../src/core/sites/report-frame';

describe('isReportFrameUrl', () => {
  it.each([
    'https://www.heritage.go.kr/a',
    'http://heritage.go.kr/a',
    'https://portal.nrich.go.kr/x',
    'https://www.e-minwon.go.kr/x',
    'https://digital.khs.go.kr/x',
    'https://www.cha.go.kr/x',
    'https://www.cihc.or.kr/x',
    'https://www.iha.go.kr/x',
    'http://116.67.83.213/a',
  ])('%s는 보고서 프레임이다', (url) => {
    expect(isReportFrameUrl(url)).toBe(true);
  });

  it.each([
    'https://116.67.83.213/a',
    'https://www.riss.kr/a',
    'https://heritage.go.kr.evil.com/a',
    'https://evilheritage.go.kr/a',
    'ftp://www.heritage.go.kr/a',
    'not a url',
    '',
  ])('%s는 보고서 프레임이 아니다', (url) => {
    expect(isReportFrameUrl(url)).toBe(false);
  });
});

describe('frameUrlForMatching', () => {
  it('http(s) 프레임은 자기 주소를 쓴다', () => {
    expect(
      frameUrlForMatching({
        href: 'https://www.heritage.go.kr/a',
        protocol: 'https:',
        origin: 'https://www.heritage.go.kr',
      }),
    ).toBe('https://www.heritage.go.kr/a');
  });
  it('about:blank·blob 프레임은 출처를 쓴다', () => {
    expect(frameUrlForMatching({ href: 'about:blank', protocol: 'about:', origin: 'https://www.heritage.go.kr' })).toBe(
      'https://www.heritage.go.kr/',
    );
    expect(frameUrlForMatching({ href: 'about:blank', protocol: 'about:', origin: 'null' })).toBe('');
  });
});
