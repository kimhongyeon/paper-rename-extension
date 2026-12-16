import { describe, expect, it } from 'vitest';
import type { Template } from '../../core/format/template';
import { cleanReportValue, paperCitation, presetChoices, withEdits } from './format';
import { BUILTIN_PAPER_PRESETS } from '../../core/format/presets';

describe('팝업 서지 표시', () => {
  it('보고서 인용에 사용할 값이 없으면 논문 인용 양식으로 대체한다', () => {
    const preset = BUILTIN_PAPER_PRESETS[0] as Template;
    expect(paperCitation({ documentType: 'report' }, preset)).toBe(paperCitation({}, preset));
  });

  it('원본을 바꾸지 않고 사용자가 수정한 값만 덮어쓴다', () => {
    const original = { titleMain: '원제', authors: ['저자'], year: '2020' };
    const edited = withEdits(original, { titleMain: '수정 제목', year: '' });
    expect(edited).toEqual({ titleMain: '수정 제목', authors: ['저자'], year: '' });
    expect(original).toEqual({ titleMain: '원제', authors: ['저자'], year: '2020' });
  });

  it('보고서 사이트의 안내 문구는 값으로 쓰지 않고 정상 값은 공백을 정리한다', () => {
    expect(cleanReportValue('궁금하신 사항은 문의하시기 바랍니다')).toBe('');
    expect(cleanReportValue('  발굴   조사  ')).toBe('발굴 조사');
  });

  it('논문과 보고서 전용 양식은 각 자료 유형에만 제시한다', () => {
    const template = (id: string, field: 'authors' | 'permitNumber' | 'title'): Template => ({
      id,
      name: id,
      locale: 'ko',
      byType: { default: [{ kind: 'field', field }] },
    });
    const paper = template('paper', 'authors');
    const report = template('report', 'permitNumber');
    const both = template('both', 'title');
    expect(presetChoices('paper', [paper, report, both]).user).toEqual([paper, both]);
    expect(presetChoices('report', [paper, report, both]).user).toEqual([report, both]);
  });
});
