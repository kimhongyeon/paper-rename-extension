import type { Settings } from '../core/config/settings';

export type ThemeSetting = Settings['theme'];
export type ResolvedTheme = 'light' | 'dark';

/** 초기 화면과 설정 변경 시 공통으로 사용하는 localStorage 키 */
export const THEME_CACHE_KEY = 'theme';
export const DARK_QUERY = '(prefers-color-scheme: dark)';

export function isThemeSetting(value: unknown): value is ThemeSetting {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function resolveTheme(setting: ThemeSetting, prefersDark: boolean): ResolvedTheme {
  if (setting === 'light' || setting === 'dark') return setting;
  return prefersDark ? 'dark' : 'light';
}

export function prefersDark(win: Window): boolean {
  return typeof win.matchMedia === 'function' && win.matchMedia(DARK_QUERY).matches;
}
