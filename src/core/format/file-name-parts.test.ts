// 3.12: core로 옮긴 파일 이름 조각 도우미.
import { describe, expect, it } from 'vitest';
import { paperFilenameFromUrl, reportFilenameFromUrl, stripPaperExtension, stripPdfExtension } from './file-name-parts';

describe('stripPaperExtension', () => {
  it('끝이 실제로 문서 확장자일 때만 뗀다(? # 뒤가 붙은 글자를 잘못 자르지 않는다)', () => {
    expect(stripPaperExtension('a.pdf')).toBe('a');
    expect(stripPaperExtension('a.pdf?x=1')).toBe('a.pdf?x=1');
    expect(stripPaperExtension('report.PDF#page=2')).toBe('report.PDF#page=2');
  });
});

describe('다운로드 주소의 원래 파일명', () => {
  it('논문과 보고서의 매개변수 우선순위를 지키고 경로는 제거한다', () => {
    const url = 'https://example.org/download?filename=paper.pdf&file=report.pdf';
    expect(paperFilenameFromUrl(url)).toBe('paper.pdf');
    expect(reportFilenameFromUrl(url)).toBe('report.pdf');
    expect(paperFilenameFromUrl('https://example.org/files/%ED%95%9C%EA%B8%80.pdf')).toBe('한글.pdf');
  });

  it('잘못된 URL과 퍼센트 인코딩도 원래 경로 끝을 안전하게 반환한다', () => {
    expect(paperFilenameFromUrl('http://[/%bad.pdf?x=1')).toBe('%bad.pdf');
    expect(reportFilenameFromUrl('http://[/%bad.pdf?x=1')).toBe('%bad.pdf');
    expect(paperFilenameFromUrl('https://example.org/%bad.pdf')).toBe('%bad.pdf');
    expect(reportFilenameFromUrl('https://example.org/%bad.pdf')).toBe('%bad.pdf');
    expect(paperFilenameFromUrl(null)).toBe('');
    expect(reportFilenameFromUrl(null)).toBe('');
  });
});

it('주소에 파일명과 경로가 없으면 빈 이름을 반환한다', () => {
  expect(paperFilenameFromUrl('https://example.org/')).toBe('');
  expect(reportFilenameFromUrl('https://example.org/')).toBe('');
  expect(paperFilenameFromUrl('https://example.org/download?filename=')).toBe('download');
  expect(reportFilenameFromUrl('https://example.org/download?file=')).toBe('download');
});

it('PDF 확장자를 제거할 때 빈 입력을 안전하게 처리한다', () => {
  expect(stripPdfExtension(null)).toBe('');
  expect(stripPdfExtension('report.PDF')).toBe('report');
});
