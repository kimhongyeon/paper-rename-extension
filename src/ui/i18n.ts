// 4.12(PLAN.md 10.5): 화면 문자열. 값은 src/locales/<언어>.yml이고, 언어는 브라우저 언어를 따른다(browser.i18n은 언어를 고를 수 없다).
// 팝업·옵션 화면만 이 모듈을 쓴다. 콘텐츠 스크립트는 쓰지 않는다(화면 문자열이 없다).
import { i18n } from '#i18n';

export const t = i18n.t;

/** 지금 화면 언어(ko·en). 브라우저 언어가 둘 다 아니면 기본 언어(ko)의 문자열이 나오므로 ko다. */
export function uiLanguage(): 'ko' | 'en' {
  return t('uiLanguage') === 'en' ? 'en' : 'ko';
}

/** 확장 화면(팝업·옵션)의 문서 제목과 lang. 크롬은 확장 HTML의 __MSG_…__를 바꾸지 않는다. */
export function applyDocumentLocale(title: string): void {
  document.title = title;
  document.documentElement.lang = uiLanguage();
}
