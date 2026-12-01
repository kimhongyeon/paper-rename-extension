// 화면 테마 (PLAN.md 9.5, 3.9). 설정 theme: 'system' | 'light' | 'dark'(기본 system).
// - <html data-theme="light|dark">로 적용한다. system이면 OS 설정(prefers-color-scheme)을 따르고, 바뀌면 열린 화면도 따라간다.
// - 설정은 비동기 저장소에 있어 그대로 두면 화면을 열 때 밝은 화면이 잠깐 보인다. 그래서 설정을 바꿀 때 localStorage에도
//   테마 값만 복사해 두고, public/theme-init.js가 <head>에서 그 값을 읽어 먼저 적용한다. localStorage에는 이 값 말고 아무것도 두지 않는다.
import { useEffect } from 'react';
import { readSettings, settingsItem, type Settings } from '../core/config/settings';

export type ThemeSetting = Settings['theme'];
export type ResolvedTheme = 'light' | 'dark';

/** localStorage 키(public/theme-init.js와 같아야 한다) */
export const THEME_CACHE_KEY = 'theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function isThemeSetting(value: unknown): value is ThemeSetting {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function resolveTheme(setting: ThemeSetting, prefersDark: boolean): ResolvedTheme {
  if (setting === 'light' || setting === 'dark') return setting;
  return prefersDark ? 'dark' : 'light';
}

function prefersDark(win: Window): boolean {
  return typeof win.matchMedia === 'function' && win.matchMedia(DARK_QUERY).matches;
}

/**
 * 테마를 적용하고, system이면 OS 설정이 바뀔 때 다시 적용한다.
 * @returns 구독을 끊는 함수
 */
export function applyTheme(setting: ThemeSetting, doc: Document = document, win: Window = window): () => void {
  const set = () => {
    doc.documentElement.dataset.theme = resolveTheme(setting, prefersDark(win));
  };
  set();
  if (setting !== 'system' || typeof win.matchMedia !== 'function') return () => undefined;
  const media = win.matchMedia(DARK_QUERY);
  media.addEventListener('change', set);
  return () => media.removeEventListener('change', set);
}

/** 깜빡임 방지용 사본을 남긴다(테마 값만). localStorage를 쓸 수 없으면 조용히 넘어간다. */
export function cacheTheme(setting: ThemeSetting, storage: Pick<Storage, 'setItem'> | null = safeLocalStorage()): void {
  try {
    storage?.setItem(THEME_CACHE_KEY, setting);
  } catch (_error) {
    // 사생활 모드 등으로 막혀 있으면 깜빡임 방지만 빠진다.
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (_error) {
    return null;
  }
}

/** 설정의 테마를 바꾼다: 저장소와 localStorage 양쪽에 쓴다. */
export async function setThemeSetting(setting: ThemeSetting): Promise<void> {
  const settings = await readSettings();
  cacheTheme(setting);
  await settingsItem.setValue({ ...settings, theme: setting });
}

/** 화면 최상위에서 한 번 쓴다: 설정의 테마를 적용하고, 설정·OS가 바뀌면 따라간다. */
export function useTheme(): void {
  useEffect(() => {
    let stopMedia: () => void = () => undefined;
    let active = true;
    const use = (setting: unknown) => {
      if (!active) return;
      const theme = isThemeSetting(setting) ? setting : 'system';
      stopMedia();
      stopMedia = applyTheme(theme);
      cacheTheme(theme);
    };
    readSettings().then((settings) => use(settings.theme));
    const unwatch = settingsItem.watch((next) => use(next?.theme));
    return () => {
      active = false;
      stopMedia();
      unwatch();
    };
  }, []);
}
