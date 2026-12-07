// 4.12(PLAN.md 10.5): 화면 문자열 파일. ko·en의 키 집합과 이름 있는 치환이 같고 빈 값이 없다.
import { describe, expect, it } from 'vitest';
import { chromeMessages, useUiLanguage } from '../../helpers/fake-i18n';
import { t, uiLanguage } from '../../../src/ui/i18n';

const placeholders = (text: string) => [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort();

describe('화면 문자열 파일(ko·en)', () => {
  const ko = chromeMessages('ko');
  const en = chromeMessages('en');
  it('키 집합이 같다', () => expect(Object.keys(en).sort()).toEqual(Object.keys(ko).sort()));
  it('빈 값이 없다', () => {
    for (const [key, value] of [...Object.entries(ko), ...Object.entries(en)])
      expect(value.message.trim(), key).not.toBe('');
  });
  it('키마다 이름 있는 치환이 같다', () => {
    for (const key of Object.keys(ko))
      expect(placeholders(en[key]?.message ?? ''), key).toEqual(placeholders(ko[key]!.message));
  });
  it('$1 꼴 치환은 쓰지 않는다(크롬 쪽 치환에 기대지 않는다)', () => {
    for (const [key, value] of [...Object.entries(ko), ...Object.entries(en)])
      expect(value.message, key).not.toMatch(/\$\d/);
  });
  it('다른 화면을 가리키는 문구는 그 화면의 실제 이름을 쓴다', () => {
    // 자동 보정 알림이 AI 탭의 자동 보강 토글을 이름으로 가리킨다(옛 이름이 남았던 적이 있다)
    for (const m of [ko, en])
      expect(m.options_library_autoFix_noticeExternal!.message).toContain(m.options_ai_autoEnrich!.message);
    // 키 보관소는 한 이름으로 부른다
    for (const [key, value] of Object.entries(ko)) expect(value.message, key).not.toContain('열쇠');
  });
  it('크롬 이름 상한: 이름 75자, 설명 132자', () => {
    for (const m of [ko, en]) {
      expect(m.extName!.message.length).toBeLessThanOrEqual(75);
      expect(m.extDescription!.message.length).toBeLessThanOrEqual(132);
    }
  });
});

describe('화면 언어', () => {
  it('브라우저 언어를 따른다(테스트 기본 ko, en으로 바꿀 수 있다)', () => {
    expect(uiLanguage()).toBe('ko');
    expect(t('extName')).toBe('논문·보고서 PDF 인용식 파일명');
    useUiLanguage('en');
    expect(uiLanguage()).toBe('en');
    expect(t('extName')).toBe('Citation-Style PDF Names for Papers and Reports');
  });
});

describe('확장 이름(코드의 값과 화면 문자열 파일)', () => {
  it('APP_NAMES가 ko·en의 extName과 같다', async () => {
    const { APP_NAMES } = await import('../../../src/core/config/app');
    expect(APP_NAMES.ko).toBe(chromeMessages('ko').extName!.message);
    expect(APP_NAMES.en).toBe(chromeMessages('en').extName!.message);
  });
  it('툴바 제목은 브라우저 언어로(chrome.i18n이 없으면 한국어)', async () => {
    const { actionTitle } = await import('../../../src/core/config/app');
    const chromeLike = globalThis as { chrome?: unknown };
    const saved = chromeLike.chrome;
    try {
      chromeLike.chrome = { i18n: { getMessage: (key: string) => chromeMessages('en')[key]?.message ?? '' } };
      expect(actionTitle(false)).toBe('Citation-Style PDF Names for Papers and Reports');
      expect(actionTitle(true)).toBe('Citation-Style PDF Names for Papers and Reports - off');
      chromeLike.chrome = {};
      expect(actionTitle(true)).toBe('논문·보고서 PDF 인용식 파일명 - 꺼짐');
    } finally {
      chromeLike.chrome = saved;
    }
  });
});

describe('옛 설정에서 가져온 양식의 이름', () => {
  it('코드의 대신 값이 ko 문자열과 같다', async () => {
    const m = await import('../../../src/core/config/migrate-legacy');
    expect(m.IMPORTED_PAPER_PRESET_NAME).toBe(chromeMessages('ko').importedPaperPreset!.message);
    expect(m.IMPORTED_REPORT_PRESET_NAME).toBe(chromeMessages('ko').importedReportPreset!.message);
  });
});
