import { describe, expect, it } from 'vitest';
import { renderPaperFilename, renderReportFilename } from './filename';
import type { Template } from './template';

const preset: Template = {
  id: 'test',
  name: 'test',
  locale: 'ko',
  byType: { default: [{ kind: 'field', field: 'title' }] },
};

describe('파일명 길이와 빈 서지', () => {
  it('논문의 잘못된 길이 설정은 기본 상한으로 처리한다', () => {
    const title = '가'.repeat(250);
    const result = renderPaperFilename({ titleMain: title }, { preset, maxFilenameLength: 1 }, { filename: 'a.pdf' });
    expect(result.length).toBeLessThanOrEqual(180);
    expect(result.length).toBeGreaterThan(40);
    expect(result.endsWith('.pdf')).toBe(true);
  });

  it('논문 서지와 원래 이름이 모두 없으면 기본 이름을 쓴다', () => {
    expect(renderPaperFilename(null, { preset })).toBe('paper.pdf');
  });

  it('보고서 제목과 원래 이름이 모두 없으면 기본 이름을 쓴다', () => {
    expect(renderReportFilename(null, { preset })).toBe('국가유산 보고서.pdf');
  });
});
