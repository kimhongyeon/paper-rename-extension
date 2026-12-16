// B4(PLAN.md 8절): 논문 파일명 끝의 실제 글자를 확장자로 오인해 지우지 않는다.
import { describe, expect, it } from 'vitest';
import * as filename from '../../../tests/helpers/paper-filename-adapter';

const settings = { template: [{ kind: 'field', value: 'title' }] };
const pdf = { filename: 'download.pdf', mime: 'application/pdf', url: 'https://x.example/download.pdf' };

describe('stripKnownExtension', () => {
  it('문서 확장자만 지운다', () => {
    expect(filename.stripKnownExtension('report.pdf')).toBe('report');
    expect(filename.stripKnownExtension('보고서.HWPX')).toBe('보고서');
    expect(filename.stripKnownExtension('Intro to Node.js')).toBe('Intro to Node.js');
    expect(filename.stripKnownExtension('Vue.Draggable')).toBe('Vue.Draggable');
    expect(filename.stripKnownExtension('ver.2')).toBe('ver.2');
  });
});

describe('renderFilename', () => {
  it('필드 값 끝의 .js·.NET 같은 글자를 지우지 않는다', () => {
    const byPublisher = { template: [{ kind: 'field', value: 'publisher' }] };
    expect(filename.renderFilename({ publisher: 'Friends of Node.js' }, byPublisher, pdf, {})).toBe(
      'Friends of Node.js.pdf',
    );
    expect(filename.renderFilename({ publisher: 'Users of ASP.NET' }, byPublisher, pdf, {})).toBe(
      'Users of ASP.NET.pdf',
    );
    expect(filename.renderFilename({ titleMain: 'Intro to Node.js' }, settings, pdf, {})).toBe(
      '「Intro to Node.js」.pdf',
    );
  });
  it('원래 파일명 필드에서는 문서 확장자를 뗀다', () => {
    const name = filename.renderFilename(
      { originalFilename: 'final.report.pdf' },
      { template: [{ kind: 'field', value: 'originalFilename' }] },
      pdf,
      {},
    );
    expect(name).toBe('final.report.pdf');
  });
});
