import { describe, expect, it } from 'vitest';
import {
  renderPaperFilename,
  renderReportFilename,
  sanitizePaperFilenameBase,
  sanitizeReportFilenameBase,
} from './filename';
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

it('보고서형 논문에 발행기관과 연도가 없어도 제목으로 파일명을 만든다', () => {
  const result = renderPaperFilename(
    { documentType: 'report', titleMain: '백제 유적 조사' },
    { preset, reportPreset: preset },
    { filename: 'original.pdf' },
  );
  expect(result).toContain('백제 유적 조사');
  expect(result.endsWith('.pdf')).toBe(true);
});

it('빈 보고서 양식 결과는 원래 논문 파일명으로 돌아간다', () => {
  const empty: Template = { ...preset, byType: { default: [] } };
  expect(
    renderPaperFilename(
      { documentType: 'report', originalFilename: '원본.pdf' },
      { preset: empty, reportPreset: empty },
    ),
  ).toBe('원본.pdf');
});

it('보고서 파일명 길이가 없거나 유효하지 않으면 기본 상한을 적용한다', () => {
  const title = '가'.repeat(250);
  expect(sanitizeReportFilenameBase(title).length).toBe(180);
  expect(sanitizeReportFilenameBase(title, -1).length).toBe(180);
});

it('논문 파일명 정리에 유효하지 않은 길이가 오면 기본 상한을 적용한다', () => {
  const title = '가'.repeat(250);
  expect(sanitizePaperFilenameBase(title, 0, 0)).toHaveLength(180);
  expect(sanitizePaperFilenameBase(title, Number.NaN, 0)).toHaveLength(180);
});

it('보고서 제목이 금지 문자뿐이면 안전한 기본 파일명을 사용한다', () => {
  const empty: Template = { ...preset, byType: { default: [] } };
  expect(renderReportFilename({ reportTitle: '///', originalFilename: 'source.pdf' }, { preset: empty })).toBe(
    '보고서.pdf',
  );
});

it('논문 제목이 금지 문자뿐이면 안전한 기본 파일명을 사용한다', () => {
  const literal: Template = { ...preset, byType: { default: [{ kind: 'literal', text: '///' }] } };
  expect(renderPaperFilename({ titleMain: '실제 제목' }, { preset: literal })).toBe('paper.pdf');
});
