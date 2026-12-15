import { expect, it, vi } from 'vitest';
import { siteDisabled, frameDisabled, DISABLED_SITES_KEY } from './site-preferences';

it('국가유산포털을 끄면 파일 서버와 하위 프레임도 꺼진다', () => {
  const items = { [DISABLED_SITES_KEY]: ['heritage'] };
  expect(siteDisabled('http://116.67.83.213/NEW_PDF/a.pdf', items)).toBe(true);
  vi.stubGlobal('location', { href: 'https://www.riss.kr/', ancestorOrigins: ['https://www.heritage.go.kr'] });
  try {
    expect(frameDisabled(items)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
