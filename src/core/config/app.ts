// 확장 이름. manifest의 name과 action 제목, "다른 확장이 시작한 다운로드" 판정이 같은 값을 쓴다.
// 임시 이름이다. 원작자와 확정한다(PLAN.md 15절 D2).
export const APP_NAME = '논문·보고서 PDF 인용식 파일명';
export const APP_DESCRIPTION = '학술 논문과 국가유산 보고서 PDF를 인용식 파일명으로 저장합니다.';

/** 툴바 배지와 제목. 논문·보고서 기능이 둘 다 꺼졌을 때만 OFF로 표시한다(PLAN.md 6.13). */
export const ACTION_STATE = {
  OFF_BADGE_TEXT: 'OFF',
  OFF_BADGE_COLOR: '#5f6368',
  DEFAULT_TITLE: APP_NAME,
  DISABLED_TITLE: `${APP_NAME} - 꺼짐`,
} as const;
