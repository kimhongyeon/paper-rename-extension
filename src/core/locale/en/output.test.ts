import { describe, expect, it } from 'vitest';
import { enOutput } from './output';

describe('영문 서지 출력', () => {
  it('보고서와 논문의 제목 괄호를 구분한다', () => {
    expect(enOutput.titleWrap('report')).toBe('none');
    expect(enOutput.titleWrap('article-journal')).toBe('quotes');
  });
  it('한 쪽과 쪽 범위, 권과 호를 구분한다', () => {
    expect(enOutput.pages('12')).toBe('p. 12');
    expect(enOutput.pages('12-20')).toBe('pp. 12-20');
    expect(enOutput.volumeIssue('12', '3')).toBe('12(3)');
    expect(enOutput.volumeIssue('12', '')).toBe('vol. 12');
    expect(enOutput.volumeIssue('', '3')).toBe('no. 3');
  });
});

it('영문 출력에 숫자가 아닌 권호와 이름을 보존한다', () => {
  expect(enOutput.volumeIssue('Supplement', '')).toBe('Supplement');
  expect(enOutput.volumeIssue('', 'Special')).toBe('Special');
  expect(enOutput.volumeIssue('', '')).toBe('');
  expect(enOutput.defaultName('report')).toBe('report');
  expect(enOutput.defaultName('article-journal')).toBe('paper');
});
