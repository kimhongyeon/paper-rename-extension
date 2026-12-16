import { expect, it } from 'vitest';
import { renderPaperPresetText, renderReportPresetText } from './render';
import type { Template } from './template';
const preset: Template = {
  id: 'user:1',
  name: '원본',
  locale: 'ko',
  byType: { default: [{ kind: 'field', field: 'originalFilename' }] },
};
it('논문과 보고서의 원본 파일명 필드에서 PDF 확장자를 뺀다', () => {
  expect(renderPaperPresetText({ originalFilename: '논문.pdf' }, preset)).toBe('논문');
  expect(renderReportPresetText({ originalFilename: '보고서.pdf' }, preset)).toBe('보고서');
  expect(renderPaperPresetText(null, preset)).toBe('');
  expect(renderReportPresetText(undefined, preset)).toBe('');
});
