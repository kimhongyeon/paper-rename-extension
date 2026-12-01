// 3.9(PLAN.md 9.5): 화면을 그리기 전에 테마를 정해 밝은 화면이 잠깐 보이지 않게 한다.
// 확장 페이지는 인라인 스크립트를 쓸 수 없어 파일로 둔다. <head>에서 main.tsx보다 먼저 불러온다.
// 값은 src/ui/theme.ts의 cacheTheme이 localStorage에 복사해 둔 테마('system' | 'light' | 'dark')뿐이다.
(function () {
  var theme = 'system';
  try {
    theme = localStorage.getItem('theme') || 'system';
  } catch (_error) {
    // localStorage를 쓸 수 없으면 OS 설정을 따른다.
  }
  var dark = theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
