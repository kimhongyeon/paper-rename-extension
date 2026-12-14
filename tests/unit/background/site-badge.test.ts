import { describe, it, expect } from 'vitest';
import { badgeFor } from '../../../src/core/background/site-badge';
describe('사이트 배지', () => {
  const kci = 'https://www.kci.go.kr/detail';
  const nrich = 'https://portal.nrich.go.kr/';
  const settings = { settings: { enabled: { paper: false, report: true } } };
  it('탭마다 해당 기능 상태를 표시한다', () => {
    expect(badgeFor(kci, {}, [])).toBe('ON');
    expect(badgeFor(kci, settings, [])).toBe('OFF');
    expect(badgeFor(nrich, settings, [])).toBe('ON');
    expect(badgeFor('https://example.org/?url=' + kci, settings, [])).toBe('');
    expect(badgeFor(undefined, { settings: { enabled: { paper: false, report: false } } }, [])).toBe('OFF');
  });
  it('현재 기기에서 허용한 사이트와 프록시만 켜진다', () => {
    const url = 'https://journal.example.org/1';
    expect(badgeFor(url, {}, [])).toBe('');
    expect(badgeFor(url, {}, [{ origin: 'https://journal.example.org', kind: 'site' }])).toBe('ON');
    expect(
      badgeFor('https://www-riss-kr.openlib.uos.ac.kr/', {}, [
        { origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' },
      ]),
    ).toBe('ON');
  });
});

it('기본 사이트 해제는 하위 도메인과 같은 서비스만 끈다', () => {
  const items = { disabledBuiltinSites: ['kci'] };
  expect(badgeFor('https://www.kci.go.kr/', items, [])).toBe('OFF');
  expect(badgeFor('https://www.riss.kr/', items, [])).toBe('ON');
  expect(badgeFor('https://www.kci.go.kr.example.com/', items, [])).toBe('');
});
