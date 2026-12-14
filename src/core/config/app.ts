// 확장 이름. manifest의 name·description과 action 제목은 src/locales/<언어>.yml(extName·extDescription)이고 브라우저 언어를 따른다(4.12).
// 여기의 값은 그 파일과 같아야 한다(tests/unit/ui/i18n). 쓰는 곳: 화면 문자열을 못 읽을 때의 대신 값, "다른 확장이 시작한 다운로드"
// 판정(크롬은 byExtensionName을 브라우저 언어로 준다). 임시 이름이다. 원작자와 확정한다(PLAN.md 15절 D2).
export const APP_NAMES = {
  ko: '논문·보고서 PDF 인용식 파일명',
  en: 'Citation-Style PDF Names for Papers and Reports',
} as const;
export const APP_NAME = APP_NAMES.ko;

/** 툴바 배지(PLAN.md 6.13). 논문·보고서 기능이 둘 다 꺼지면 기본 배지가 OFF이고 사이트별 배지는 탭마다 따로 정한다. */
export const ACTION_STATE = {
  ON_BADGE_COLOR: '#14764a',
  OFF_BADGE_TEXT: 'OFF',
  OFF_BADGE_COLOR: '#5f6368',
} as const;

/**
 * 보고서 백그라운드가 혼자 배지를 다룰 때의 색(원본 archreport). 런타임은 start.ts가 onEnabledChange로 배지를 한곳에서 정하므로
 * 이 값은 onEnabledChange 없이 띄우는 옛 테스트에서만 쓰인다(4.14에 legacy constants에서 옮김).
 */
export const REPORT_ACTION_STATE = {
  OFF_BADGE_TEXT: 'OFF',
  OFF_BADGE_COLOR: '#9b5b1c',
} as const;

/** 확장의 화면 문자열(chrome.i18n). 없거나(테스트의 가짜 chrome) 비면 대신 값. 서비스 워커에서도 쓴다. */
export function localMessage(key: string, fallback: string): string {
  try {
    const api = (globalThis as { chrome?: { i18n?: { getMessage?: (key: string) => string } } }).chrome?.i18n;
    const message = typeof api?.getMessage === 'function' ? api.getMessage(key) : '';
    return message || fallback;
  } catch {
    return fallback;
  }
}

/** 툴바 제목: 확장 이름, 둘 다 꺼졌으면 "이름 - 꺼짐"(브라우저 언어로) */
export function actionTitle(off: boolean): string {
  const name = localMessage('extName', APP_NAME);
  return off ? `${name} - ${localMessage('actionOff', '꺼짐')}` : name;
}
