import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { isThemeSetting, prefersDark, resolveTheme, THEME_CACHE_KEY } from '../ui/theme-base';

// 팝업·설정의 <head>에서 React와 비동기 설정을 기다리지 않고 첫 화면의 테마를 정한다.
export default defineUnlistedScript(() => {
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(THEME_CACHE_KEY);
  } catch {
    // 저장소 접근이 막혀 있으면 OS 설정을 따른다.
  }
  document.documentElement.dataset.theme = resolveTheme(
    isThemeSetting(cached) ? cached : 'system',
    prefersDark(window),
  );
});
