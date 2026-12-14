// 1단계 이식 테스트. 원본(legacy-archreport/tests/run-tests.js)을 그대로 옮겼다. 단언은 node:assert를 유지한다.
// 백그라운드에 의존하는 테스트는 1.17에서 옮긴다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'vitest';
import * as extractors from '../../../src/core/extract/report/page-extractors';
import * as filename from '../../helpers/legacy-report-filename';

// 4.7: 손으로 만든 가짜 DOM 객체(fakeControl·fakeHeader·fakeDocumentForEminwon)를 실제 DOM(happy-dom)으로 바꿨다.
// 같은 값이 나오는지는 4.7 전 코드에서 확인했다(PLAN.md 10.3 4.7 결과).
function parseHtml(html: string, title?: string) {
  return new DOMParser().parseFromString(
    `<!doctype html><html><head><title>${title || ''}</title></head><body>${html}</body></html>`,
    'text/html',
  );
}

/** id="c"인 요소(컨트롤) */
function controlFrom(html: string): HTMLElement {
  const control = parseHtml(html).getElementById('c');
  assert.ok(control);
  return control;
}

function headerTable(rows: [string, string][]) {
  return `<table><tbody>${rows.map(([label, value]) => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`).join('')}</tbody></table>`;
}

interface EminwonOptions {
  permitNumber?: string;
  agency?: string;
  submittedDate?: string;
  province?: string;
  district?: string;
  omitReportTitle?: boolean;
  reportTitle?: string;
  headingText?: string;
  title?: string;
}

function documentForEminwon(fileNames?: string[], options?: EminwonOptions) {
  const uploadedFiles = fileNames || ['울산 서하리 240-1번지 유적.pdf'];
  const opts = options || {};
  const rows: [string, string][] = [
    ['허가번호', opts.permitNumber || '2024-0607'],
    ['유적명(사업명)', '울산 서하리(240-1번지) 축사 신축부지 내 유적(국비)'],
    ['발간기관', opts.agency || '(재)한울문화유산연구원'],
    ['제출일', opts.submittedDate || '2026-06-09'],
    ['조사 시도', opts.province || '울산'],
    ['조사 시군구', opts.district || '울주군'],
  ];
  if (!opts.omitReportTitle) {
    rows.splice(1, 0, ['보고서명', opts.reportTitle || '울산 서하리 240-1번지 유적']);
  }
  const script = uploadedFiles
    .map(
      (fileName: string, index: number) =>
        `RAONKUPLOAD.AddUploadedFile('${index}', "${fileName}", "encoded-${index}", "95297915", "{}", upload1.ID);`,
    )
    .join('\n');
  const heading = opts.headingText ? `<h1>${opts.headingText}</h1>` : '';
  return parseHtml(`${heading}${headerTable(rows)}<script>${script}</script>`, opts.title);
}

/** 컨트롤을 읽는다. 읽지 못하면 그 자리에서 실패한다. */
function parseControl(element: HTMLElement | null): extractors.ControlData {
  const parsed = extractors.parseDownloadControl(element);
  assert.ok(parsed);
  return parsed;
}

function readFixture(name: string) {
  return fs.readFileSync(path.resolve('tests/fixtures/report', name), 'utf8');
}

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

it('heritage fixture exposes year and direct PDF download metadata', () => {
  const html = readFixture('heritage.html');
  const text = extractors.stripTags(html);
  const control = parseHtml(html).querySelector('a[data-url]');

  const parsed = extractors.parseDownloadControl(control);

  assert.equal(extractors.extractYearFromText(text), '2021');
  assert.equal(parsed?.sourceKind, 'heritage');
  assert.equal(parsed?.sequenceNumber, '1');
  assert.equal(parsed?.originalFilename, '경주 월성 시ㆍ발굴조사보고서 1권(시굴조사).pdf');
});

it('nrich fixture exposes agency, year, and form download metadata', () => {
  const html = readFixture('nrich.html');
  const text = extractors.stripTags(html);
  const control = parseHtml(html).querySelector('button[onclick]');

  const parsed = extractors.parseDownloadControl(control);

  assert.equal(extractors.extractYearFromText(text), '2025');
  assert.equal(extractors.extractAgencyFromText(text), '국립경주문화유산연구소');
  assert.equal(parsed?.sourceKind, 'nrich');
  assert.equal(parsed?.fileIdx, '714686');
  assert.equal(parsed?.menuIdx, '1046');
  assert.equal(parsed?.fileTitle, '경주 월성 발굴조사 보고서 - C지구 가구역.pdf');
});

it('nrich preview and download controls for one PDF do not add sequence number', () => {
  const doc = parseHtml(
    `<ul><li>경주 월성 발굴조사 보고서 - C지구 가구역.pdf (50.59MB)
      <a id="preview" onclick="fnFileDownload('/kor/includeFileDownLoad.do', '714686', '1046', '');">바로보기</a>
      <a id="download" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '714686', '1046', '');">다운로드</a>
    </li></ul>`,
  );
  const preview = parseControl(doc.getElementById('preview'));
  const download = parseControl(doc.getElementById('download'));

  assert.equal(extractors.inferSequenceNumberForDownload(download, [preview, download]), '');
});

it('sequence number is inferred only for distinct sibling files', () => {
  const doc = parseHtml(
    `<ul>
      <li>경주 월성 발굴조사 보고서 - C지구 가구역.pdf (50.59MB)
        <a id="first" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '714686', '1046', '');">다운로드</a></li>
      <li>경주 월성 발굴조사 보고서 - A지구 서성벽.pdf (80.12MB)
        <a id="second" onclick="fnOriFileDownload('/kor/includeFileDownLoad.do', '714687', '1046', '');">다운로드</a></li>
    </ul>`,
  );
  const first = parseControl(doc.getElementById('first'));
  const second = parseControl(doc.getElementById('second'));

  assert.equal(extractors.inferSequenceNumberForDownload(first, [first, second]), '1');
  assert.equal(extractors.inferSequenceNumberForDownload(second, [first, second]), '2');
});

it('e-minwon detail table exposes report metadata and RAON file name', () => {
  const html = readFixture('eminwon.html');
  const files = extractors.parseRaonUploadedFiles(html);
  const context = extractors.extractEminwonContextFromDocument(documentForEminwon());
  const rendered = filename.renderFilename(context, filename.mergeSettings());

  assert.equal(files[0]?.fileTitle, '울산 서하리 240-1번지 유적.pdf');
  assert.equal(context?.permitNumber, '2024-0607');
  assert.equal(context?.reportTitle, '울산 서하리 240-1번지 유적');
  assert.equal(context?.siteName, '울산 서하리(240-1번지) 축사 신축부지 내 유적(국비)');
  assert.equal(context?.agency, '(재)한울문화유산연구원');
  assert.equal(context?.submittedDate, '2026-06-09');
  assert.equal(context?.year, '2026');
  assert.equal(context?.province, '울산');
  assert.equal(context?.district, '울주군');
  assert.equal(rendered, '(재)한울문화유산연구원, 2026, 울산 서하리 240-1번지 유적.pdf');
});

it('e-minwon multi-file contexts keep RAON order and add sequence numbers', () => {
  const contexts = extractors.extractEminwonContextsFromDocument(
    documentForEminwon(['경주읍성 III 보고서-1.pdf', '경주읍성 III 보고서-2.pdf', '경주읍성 III 보고서-3.pdf']),
  );
  const rendered = contexts.map((context) => filename.renderFilename(context, filename.mergeSettings()));

  assert.equal(contexts.length, 3);
  assert.deepEqual(
    contexts.map((context) => context?.originalFilename),
    ['경주읍성 III 보고서-1.pdf', '경주읍성 III 보고서-2.pdf', '경주읍성 III 보고서-3.pdf'],
  );
  assert.deepEqual(
    contexts.map((context) => context?.sequenceNumber),
    ['1', '2', '3'],
  );
  assert.deepEqual(rendered, [
    '(재)한울문화유산연구원, 2026, 울산 서하리 240-1번지 유적 1.pdf',
    '(재)한울문화유산연구원, 2026, 울산 서하리 240-1번지 유적 2.pdf',
    '(재)한울문화유산연구원, 2026, 울산 서하리 240-1번지 유적 3.pdf',
  ]);
});

it('e-minwon derives report title from RAON file names when table has no report title', () => {
  const contexts = extractors.extractEminwonContextsFromDocument(
    documentForEminwon(
      ['경주읍성Ⅲ 보고서-1.pdf', '경주읍성Ⅲ 보고서-2.pdf', '경주읍성Ⅲ 보고서-3.pdf', '경주읍성Ⅲ 보고서-별지.pdf'],
      {
        omitReportTitle: true,
        agency: '국가유산진흥원',
        submittedDate: '2024-01-11',
      },
    ),
  );
  const rendered = contexts.map((context) => filename.renderFilename(context, filename.mergeSettings()));

  assert.equal(contexts.length, 4);
  assert.equal(contexts[0]?.reportTitle, '경주읍성Ⅲ');
  assert.equal(contexts[0]?.agency, '국가유산진흥원');
  assert.equal(contexts[0]?.year, '2024');
  assert.deepEqual(rendered, [
    '국가유산진흥원, 2024, 경주읍성Ⅲ 1.pdf',
    '국가유산진흥원, 2024, 경주읍성Ⅲ 2.pdf',
    '국가유산진흥원, 2024, 경주읍성Ⅲ 3.pdf',
    '국가유산진흥원, 2024, 경주읍성Ⅲ 4.pdf',
  ]);
});

it('report title fallback rejects e-minwon search filter text', () => {
  const title = extractors.extractReportTitleFromDocument(
    documentForEminwon([], {
      omitReportTitle: true,
      headingText:
        '조사시도 시도 서울 부산 대구 인천 광주 대전 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 제주 시군구 제출년도 2026 2025 2024 2023 2022 2021 2020',
    }),
  );

  assert.equal(title, '');
});

it('report title fallback rejects generic CHA report list heading', () => {
  const title = extractors.extractReportTitleFromDocument(
    documentForEminwon([], {
      omitReportTitle: true,
      headingText: '발굴조사 보고서',
    }),
  );

  assert.equal(title, '');
});

it('report title fallback rejects CHA layout section heading', () => {
  const title = extractors.extractReportTitleFromDocument(
    documentForEminwon([], {
      omitReportTitle: true,
      headingText: '행정정보',
    }),
  );

  assert.equal(title, '');
});

it('agency extractor rejects CHA shell explanatory text', () => {
  const text =
    '발굴조사 보고서는 각 발간기관에서 국가유산 협업포털(e-minwon.go.kr)에 직접입력 후, 자동 연계 공개되는 시스템입니다. 궁금하신 사항이 있을 경우, 각 발간기관으로 문의하시기 바랍니다.';

  assert.equal(extractors.extractAgencyFromText(text), '');
});

it('e-minwon bulk target planner intercepts only multi-file downloads', () => {
  assert.equal(
    extractors.classifyEminwonDownloadControl(controlFrom('<input id="c" type="button" value="전체 다운로드">')),
    'all',
  );
  assert.equal(
    extractors.classifyEminwonDownloadControl(controlFrom('<input id="c" type="button" value="다운로드">')),
    'download',
  );
  assert.deepEqual(extractors.chooseEminwonDownloadTargetIndexes(4, [0, 2], 'all'), [0, 1, 2, 3]);
  assert.deepEqual(extractors.chooseEminwonDownloadTargetIndexes(4, [0, 2], 'download'), [0, 2]);
  assert.deepEqual(extractors.chooseEminwonDownloadTargetIndexes(4, [2], 'download'), []);
  assert.deepEqual(extractors.chooseEminwonDownloadTargetIndexes(1, [0], 'all'), []);
});

it('relaxed text download controls are detected only on supported archive hosts', () => {
  const cihcControl = controlFrom('<a id="c" href="#">선택된 자료 다운로드</a>');
  const parsed = extractors.relaxedDownloadControlForHost(cihcControl, 'www.cihc.or.kr');
  assert.equal(parsed?.sourceKind, 'cihc');
  assert.equal(parsed?.agency, '충남역사문화연구원');

  const digitalControl = controlFrom('<a id="c" href="#">파일 다운로드</a>');
  const digital = extractors.relaxedDownloadControlForHost(digitalControl, 'digital.khs.go.kr');
  assert.equal(digital?.sourceKind, 'digital-heritage');

  const ihaChapter = controlFrom(`<a id="c" href="javascript:getDownloadDataFile('96456');">1. 표지</a>`);
  const ihaParsed = extractors.relaxedDownloadControlForHost(ihaChapter, 'www.iha.go.kr');
  assert.equal(ihaParsed?.sourceKind, 'iha');

  const ihaMain = controlFrom('<a id="c" href="#">다운로드</a>');
  assert.equal(extractors.relaxedDownloadControlForHost(ihaMain, 'www.iha.go.kr')?.sourceKind, 'iha');

  assert.equal(extractors.relaxedDownloadControlForHost(cihcControl, 'www.heritage.go.kr'), null);
  assert.equal(
    extractors.relaxedDownloadControlForHost(controlFrom('<a id="c" href="#">마이 Box 담기</a>'), 'digital.khs.go.kr'),
    null,
  );
  assert.equal(
    extractors.relaxedDownloadControlForHost(controlFrom('<a id="c" href="#">1. 표지</a>'), 'www.iha.go.kr'),
    null,
  );
});

it('iha infos list exposes agency and production year', () => {
  const doc = parseHtml(
    '<ul class="infos"><li><strong>생산기관</strong><p>국립무형유산원</p></li><li><strong>생산년도</strong><p>2012</p></li></ul>',
  );

  const facts = extractors.extractTableFactsFromDocument(doc);
  assert.equal(facts.agency, '국립무형유산원');
  assert.equal(facts.year, '2012');
});

it('iha strong.tt wins as report title', () => {
  const doc = parseHtml(
    '<h1>무형유산지식새김</h1><strong class="tt">무형문화유산 자원조사 연구(무형문화유산 연구총서 3)</strong>',
  );

  assert.equal(extractors.extractReportTitleFromDocument(doc), '무형문화유산 자원조사 연구(무형문화유산 연구총서 3)');
});

it('국가유산포털 간행물은 사이트 로고 대신 상세 제목을 읽는다', () => {
  const doc = parseHtml(
    '<h2>국가유산청 국가유산포털</h2><h1 class="h-tit">국가유산 간행물</h1><strong class="board-view-title">해양유산 NEXT</strong>',
  );
  assert.equal(extractors.extractReportTitleFromDocument(doc), '해양유산 NEXT');
});

it('cihc info-title wins over site logo h1 as report title', () => {
  const doc = parseHtml('<h1>충남역사문화연구원</h1><div class="info-title">조선왕실 가봉태실 근현대 학술자료집</div>');

  assert.equal(extractors.extractReportTitleFromDocument(doc), '조선왕실 가봉태실 근현대 학술자료집');
});

it('cihc detail table derives year from generated date', () => {
  const doc = parseHtml(headerTable([['촬영(생성)일자', '2025-12-31']]));

  const facts = extractors.extractTableFactsFromDocument(doc);
  assert.equal(facts.submittedDate, '2025-12-31');
  assert.equal(facts.year, '2025');
});

// ── 0.2.1: 확장자 보호, 바이트 한도, 엔티티 디코딩, 빈 URL 컨텍스트 중복 억제 ──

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

it('truncateToByteLength cuts on code point boundaries and renderFilename budgets sequenceNumber + extension', () => {
  assert.equal(filename.truncateToByteLength('가나다라', 9), '가나다');
  assert.equal(filename.truncateToByteLength('a🙂b', 4), 'a');
  assert.equal(filename.truncateToByteLength('a🙂b', 5), 'a🙂');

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

it('decodeHtmlEntities decodes numeric entities and stripTags strips script/style contents', () => {
  assert.equal(extractors.decodeHtmlEntities('경주&#x0020;월성&#40;1권&#41;&apos;s'), "경주 월성(1권)'s");
  assert.equal(
    extractors.stripTags('<div>발행년도 2025<script>var year = 1999;</script><style>.x{}</style></div>'),
    '발행년도 2025',
  );
});

it('extractTableFactsFromDocument normalizes label spacing and rejects oversized layout cells', () => {
  const doc = parseHtml(
    headerTable([
      ['조사기관', '국립문화유산연구원'],
      ['발간 연도', '2023'],
      ['조사시도', '경북'],
      ['보고서명', '가'.repeat(250)],
    ]),
  );
  const facts = extractors.extractTableFactsFromDocument(doc);
  assert.equal(facts.agency, '국립문화유산연구원');
  assert.equal(facts.year, '2023');
  assert.equal(facts.province, '경북');
  assert.equal(facts.reportTitle, undefined);
});

// 원본 "package metadata and LICENSE use GPL-2.0-only"를 통합 레포의 루트 파일에 맞춰 옮겼다.
// 원작자가 두 레포의 라이선스를 MIT로 바꿨으므로(원본 90cf9f3) MIT를 확인한다.
// 원본 "manifest and package versions stay aligned"는 옮기지 않는다: WXT가 manifest 버전을 package.json에서 만들므로
// 두 값이 어긋날 수 없다.
it('package metadata and LICENSE use MIT', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const licenseText = fs.readFileSync(path.resolve('LICENSE'), 'utf8');

  assert.equal(packageJson.license, 'MIT');
  assert.match(licenseText, /^MIT License\b/);
});
