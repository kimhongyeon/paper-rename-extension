// 2.9(PLAN.md S7): 다운로드가 문서인지. 근거는 크롬이 정한 filename과 mime뿐이다.
import { describe, expect, it } from 'vitest';
import { classifyDownloadType, extensionOf, typeAllowsRename } from '../../../src/core/download/document-type';

describe('classifyDownloadType', () => {
  it.each([
    [{ filename: 'paper.pdf' }, '.pdf'],
    [{ filename: 'C:\\Users\\me\\Downloads\\보고서.HWP' }, '.hwp'],
    [{ filename: 'download.do', mime: 'application/pdf' }, '.pdf'],
    [{ filename: 'FullText', mime: 'application/pdf; charset=binary' }, '.pdf'],
    [{ filename: 'x', mime: 'application/vnd.hancom.hwpx' }, '.hwpx'],
    [{ filename: 'bundle.zip', mime: 'application/octet-stream' }, '.zip'],
  ])('%o는 문서(%s)', (item, extension) => {
    expect(classifyDownloadType(item)).toEqual({ verdict: 'document', extension });
  });

  it.each([
    { filename: 'citation.ris' },
    { filename: 'export.csv', mime: 'text/csv' },
    { filename: 'figure.png', mime: 'image/png' },
    { filename: 'refs.bib', mime: 'application/octet-stream' },
    { filename: 'image', mime: 'image/jpeg' },
    { filename: 'download.do', mime: 'text/html' },
    { filename: 'data', mime: 'application/json' },
  ])('%o는 문서가 아니다', (item) => {
    expect(classifyDownloadType(item).verdict).toBe('not-document');
  });

  it.each([
    { filename: 'FullText' },
    { filename: 'FullText', mime: 'application/octet-stream' },
    { filename: 'download.do', mime: 'application/octet-stream' },
    { filename: 'fileDown.jsp', mime: 'application/x-download' },
    {},
  ])('%o는 형식을 알 수 없다', (item) => {
    expect(classifyDownloadType(item).verdict).toBe('unknown');
  });

  it('페이지가 보낸 originalFilename은 보지 않는다', () => {
    const item = { filename: 'citation.ris', mime: 'application/x-research-info-systems', originalFilename: 'a.pdf' };
    expect(classifyDownloadType(item).verdict).toBe('not-document');
  });

  it('extensionOf는 경로의 마지막 조각만 본다', () => {
    expect(extensionOf('dir.pdf/name')).toBe('');
    expect(extensionOf('/a/b/c.PDF?x=1')).toBe('.pdf');
  });
});

describe('typeAllowsRename', () => {
  it('문서는 사이트와 상관없이, 문서가 아니면 언제나 거절, 형식을 모르면 등록 사이트일 때만', () => {
    expect(typeAllowsRename({ filename: 'a.pdf' }, () => false)).toBe(true);
    expect(typeAllowsRename({ filename: 'a.ris' }, () => true)).toBe(false);
    expect(typeAllowsRename({ filename: 'FullText' }, () => true)).toBe(true);
    expect(typeAllowsRename({ filename: 'FullText' }, () => false)).toBe(false);
  });
});
