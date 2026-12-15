import { describe, expect, it } from 'vitest';
import { fromLegacyPaperSettings, fromLegacyReportSettings, wrapFromBracketMode } from './legacy-template';

describe('기존 양식 설정 변환', () => {
  it('괄호 설정을 새 양식의 괄호 형식으로 옮긴다', () => {
    expect(wrapFromBracketMode('double')).toBe('double-corner');
    expect(wrapFromBracketMode('unknown')).toBeUndefined();
    const result = fromLegacyPaperSettings({
      template: [
        { kind: 'field', value: 'title' },
        { kind: 'field', value: 'journal' },
      ],
      titleBracketMode: 'double',
      journalBracketMode: 'single',
      thesisTitleBracketMode: 'none',
    });
    expect(result.template.byType.default).toEqual([
      { kind: 'field', field: 'title', options: { wrap: 'double-corner' } },
      { kind: 'field', field: 'journal', options: { wrap: 'single-corner' } },
    ]);
    expect(result.template.byType.thesis?.[0]).toEqual({ kind: 'field', field: 'title', options: { wrap: 'none' } });
  });

  it('사용하지 않는 쪽수와 알 수 없는 필드를 빼고 알 수 없는 필드를 보고한다', () => {
    const result = fromLegacyPaperSettings({
      includePages: false,
      template: [
        null,
        { kind: 'field', value: 'pages' },
        { kind: 'field', value: 'mystery' },
        { kind: 'field', value: 'mystery' },
      ],
    });
    expect(result.template.byType.default).toEqual([]);
    expect(result.dropped).toEqual(['pages', 'mystery']);
  });

  it('사용자 구분자와 짝이 없는 괄호를 글자로 보존한다', () => {
    const result = fromLegacyReportSettings({
      template: [
        { kind: 'separator', value: 'openParen' },
        { kind: 'separator', value: 'custom', text: ' / ' },
        { kind: 'field', value: 'reportTitle' },
        { kind: 'separator', value: 'unusual', text: '!' },
        { kind: 'text', value: '기록' },
      ],
    });
    expect(result.template.byType.default).toEqual([
      { kind: 'text', text: '(' },
      { kind: 'text', text: ' / ' },
      { kind: 'field', field: 'title' },
      { kind: 'text', text: '!' },
      { kind: 'literal', text: '기록' },
    ]);
  });

  it('잘못된 토큰 목록과 보고서에 없는 필드를 안전하게 처리한다', () => {
    expect(fromLegacyPaperSettings({ template: null }).template.byType.default).toEqual([]);
    const result = fromLegacyReportSettings({
      template: [
        { kind: 'field', value: 'agency' },
        { kind: 'field', value: 'invalid' },
      ],
    });
    expect(result.template.byType.default).toEqual([{ kind: 'field', field: 'publisher' }]);
    expect(result.dropped).toEqual(['invalid']);
  });

  it('이전 양식에 값이 빠진 항목은 건너뛰고 대체 글자와 알 수 없는 구분자는 보존한다', () => {
    const result = fromLegacyReportSettings({
      template: [
        { kind: 'field' },
        { kind: 'separator', value: 'custom' },
        { kind: 'separator', value: 'custom', text: '·' },
        { kind: 'separator', value: 'unknown' },
        { kind: 'text', text: '문화재' },
        { kind: 'text' },
        { kind: 'text', value: '', text: '무시할 대체값' },
        { kind: 'unsupported', value: '넣지 않을 값' },
        { kind: 'field', value: 'reportTitle' },
      ],
    });
    expect(result.template.byType.default).toEqual([
      { kind: 'text', text: '' },
      { kind: 'text', text: '·' },
      { kind: 'text', text: 'unknown' },
      { kind: 'literal', text: '문화재' },
      { kind: 'field', field: 'title' },
    ]);
    expect(result.dropped).toEqual([]);
  });
});
