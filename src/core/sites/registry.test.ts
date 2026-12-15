import { expect, it } from 'vitest';
import { siteForUrl } from './registry';

it('HTTP 전용 파일 서버는 허용하지만 다른 프로토콜은 거부한다', () => {
  expect(siteForUrl(new URL('http://116.67.83.213/NEW_PDF/a.pdf'))?.id).toBe('heritage-files');
  expect(siteForUrl(new URL('ftp://www.riss.kr/'))).toBeUndefined();
});
