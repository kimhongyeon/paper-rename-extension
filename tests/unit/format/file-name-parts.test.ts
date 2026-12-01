// 3.12: core로 옮긴 파일 이름 조각 도우미.
import { describe, expect, it } from 'vitest';
import { stripPaperExtension } from '../../../src/core/format/file-name-parts';

describe('stripPaperExtension', () => {
  it('끝이 실제로 문서 확장자일 때만 뗀다(? # 뒤가 붙은 글자를 잘못 자르지 않는다)', () => {
    expect(stripPaperExtension('a.pdf')).toBe('a');
    expect(stripPaperExtension('a.pdf?x=1')).toBe('a.pdf?x=1');
    expect(stripPaperExtension('report.PDF#page=2')).toBe('report.PDF#page=2');
  });
});
