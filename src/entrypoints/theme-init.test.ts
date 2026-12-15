import { expect, it, vi, afterEach } from 'vitest';
import theme from './theme-init';
import { THEME_CACHE_KEY } from '../ui/theme-base';
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(THEME_CACHE_KEY);
  delete document.documentElement.dataset.theme;
});
it('저장한 값이 있으면 운영체제보다 우선한다', () => {
  localStorage.setItem(THEME_CACHE_KEY, 'dark');
  theme.main();
  expect(document.documentElement.dataset.theme).toBe('dark');
});
it('저장소 접근이 거부된 경우에도 시스템 테마를 적용한다', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error();
  });
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
  theme.main();
  expect(document.documentElement.dataset.theme).toBe('dark');
});
