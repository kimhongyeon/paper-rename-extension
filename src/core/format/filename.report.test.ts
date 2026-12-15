import assert from 'node:assert/strict';
import { it } from 'vitest';
import * as filename from '../../../tests/helpers/report-filename-adapter';
it('default filename uses citation commas and removes duplicate attachment title', () => {
  const actual = filename.renderFilename(
    {
      reportTitle: '정읍 고부구읍성',
      fileTitle: '정읍 고부구읍성.pdf',
      originalFilename: '정읍 고부구읍성.pdf',
      year: '2009',
      agency: '전북문화재연구원',
    },
    filename.mergeSettings(),
  );

  assert.equal(actual, '전북문화재연구원, 2009, 정읍 고부구읍성.pdf');
});

it('underscore separator appears only when user template asks for it', () => {
  const settings = filename.mergeSettings({
    template: [
      { kind: 'field', value: 'reportTitle' },
      { kind: 'separator', value: 'underscore' },
      { kind: 'field', value: 'attachmentTitle' },
    ],
  });

  const actual = filename.renderFilename(
    {
      reportTitle: '홍성 홍주읍성',
      attachmentTitle: '북문지',
      originalFilename: 'source.pdf',
    },
    settings,
  );

  assert.equal(actual, '홍성 홍주읍성_북문지.pdf');
});

it('template reordering changes preview and output', () => {
  const settings = filename.mergeSettings({
    template: [
      { kind: 'field', value: 'year' },
      { kind: 'separator', value: 'space' },
      { kind: 'field', value: 'agency' },
      { kind: 'separator', value: 'space' },
      { kind: 'field', value: 'reportTitle' },
    ],
  });

  const actual = filename.renderFilename(
    {
      reportTitle: '경주 월성 발굴조사 보고서',
      year: '2025',
      agency: '국립경주문화유산연구소',
      originalFilename: 'report.pdf',
    },
    settings,
  );

  assert.equal(actual, '2025 국립경주문화유산연구소 경주 월성 발굴조사 보고서.pdf');
});

it('filename sanitizer removes Windows-forbidden characters and duplicate extension', () => {
  const actual = filename.renderFilename(
    {
      reportTitle: '홍성 / 홍주읍성: 북문지\n유적 발굴조사보고서.pdf',
      originalFilename: '원본.pdf',
    },
    filename.mergeSettings(),
  );

  assert.equal(actual, '홍성 홍주읍성 북문지 유적 발굴조사보고서.pdf');
});

it('attachment title derives meaningful volume labels', () => {
  const actual = filename.deriveAttachmentTitle(
    '경주 월성 시·발굴 조사 보고서',
    '경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf',
  );

  assert.equal(actual, '1권(시굴조사)');
});

it('renderFilename ignores .do, .ajax, and .nihc script names and picks real document extensions', () => {
  assert.equal(
    filename.chooseExtension('includeFileDownLoad.do', { filename: 'download.pdf', mime: 'application/pdf' }),
    '.pdf',
  );
  assert.equal(
    filename.chooseExtension('', { filename: 'get_item_filedownload.ajax', mime: 'application/haansofthwp' }),
    '.hwp',
  );
  assert.equal(
    filename.renderFilename(
      {
        reportTitle: '경주 월성 발굴조사 보고서',
        year: '2025',
        agency: '국립경주문화유산연구소',
        downloadUrl: '/kor/includeFileDownLoad.do',
      },
      filename.mergeSettings(),
      { filename: 'download.pdf', mime: 'application/pdf' },
    ),
    '국립경주문화유산연구소, 2025, 경주 월성 발굴조사 보고서.pdf',
  );
  assert.equal(
    filename.renderFilename(
      {
        reportTitle: '무형문화유산 자원조사 연구',
        year: '2012',
        agency: '국립무형유산원',
      },
      filename.mergeSettings(),
      {
        filename: 'get_item_filedownload.ajax',
        url: 'https://www.iha.go.kr/service/get_item_filedownload.ajax?item_rowid=96455',
        mime: 'application/pdf',
      },
    ),
    '국립무형유산원, 2012, 무형문화유산 자원조사 연구.pdf',
  );
});

it('renderFilename budgets sequenceNumber + extension', () => {
  const longRendered = filename.renderFilename(
    {
      agency: '(재)한울문화유산연구원',
      year: '2026',
      reportTitle: '가'.repeat(120),
      sequenceNumber: '12',
    },
    filename.mergeSettings(),
    { filename: 'report.pdf' },
    { maxBytes: 235 },
  );

  assert.ok(filename.byteLength(longRendered) <= 235, `actual bytes: ${filename.byteLength(longRendered)}`);
  assert.ok(longRendered.endsWith(' 12.pdf'), longRendered);
});
