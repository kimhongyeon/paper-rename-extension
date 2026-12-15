import assert from 'node:assert/strict';
import { it } from 'vitest';
import * as citation from '../../../tests/helpers/paper-citation-adapter';
import { MAX_FILENAME_BYTES } from '../config/limits';
import * as filename from '../../../tests/helpers/paper-filename-adapter';
import { fullMeta } from '../../../tests/fixtures/paper/full-metadata';

it('full citation renders all present fields', () => {
  assert.equal(
    citation.renderFullCitation(fullMeta, filename.safeSettings()),
    '김영희·박철수, 2025, 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」, 『한국문학연구』 42(3), 한국문학회, 15-42쪽',
  );
});

it('filename omits pages when includePages is false', () => {
  const settings = filename.safeSettings({ includePages: false });
  const actual = filename.renderFilename(fullMeta, settings, { filename: 'article.pdf' });
  assert.ok(!actual.includes('15-42쪽'));
});

it('citation omits empty journal section for thesis-like metadata', () => {
  const thesis = Object.assign({}, fullMeta, {
    journalName: '',
    volume: '',
    issue: '',
    publisher: '서울대학교 대학원',
    pageFirst: '',
    pageLast: '',
  });
  assert.equal(
    citation.renderFullCitation(thesis, filename.safeSettings()),
    '김영희·박철수, 2025, 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」, 서울대학교 대학원',
  );
});

it('filename sanitizer removes forbidden characters and duplicate extension', () => {
  const actual = filename.renderFilename(
    {
      authors: ['홍길동'],
      titleMain: '홍성 / 홍주읍성: 북문지.pdf',
      journalName: '문화재 <연구>',
      publisher: 'A|B 연구소',
      year: '2026',
      originalFilename: 'source.pdf',
    },
    filename.safeSettings({ includePages: false }),
  );

  assert.equal(actual, '홍길동, 2026, 「홍성 홍주읍성 북문지」, 『문화재 연구』, A B 연구소.pdf');
});

it('custom chip order changes rendered filename', () => {
  const settings = filename.safeSettings({
    includePages: false,
    template: [
      { kind: 'field', value: 'year' },
      { kind: 'separator', value: 'underscore' },
      { kind: 'field', value: 'authors' },
      { kind: 'separator', value: 'underscore' },
      { kind: 'field', value: 'title' },
    ],
  });

  assert.equal(
    filename.renderFilename(fullMeta, settings, { filename: 'paper.pdf' }),
    '2025_김영희·박철수_「근대 문학의 매체성과 독자 잡지 문화를 중심으로」.pdf',
  );
});

it('max filename length is respected including extension', () => {
  const longTitle = '가'.repeat(300);
  const actual = filename.renderFilename(
    {
      titleMain: longTitle,
      originalFilename: 'long.pdf',
    },
    filename.safeSettings({ maxFilenameLength: 60 }),
  );

  assert.ok(actual.length <= 60);
  assert.ok(actual.endsWith('.pdf'));
});

it('default field list does not include sequence number', () => {
  const fields = filename.DEFAULT_TEMPLATE.filter((token) => token.kind === 'field').map((token) => token.value);
  assert.ok(!fields.includes('sequenceNumber'));
});

it('default filename matches requested KCI citation filename', () => {
  const actual = filename.renderFilename(
    {
      authors: ['이차원', 'Lee ChaWon'],
      titleMain: '백제 한성기 몽촌토성의 성격과 기능',
      journalName: '백제학보',
      issue: '53',
      publisher: '백제학회',
      year: '2025',
      originalFilename: 'download.pdf',
    },
    filename.safeSettings(),
    { filename: 'download.pdf' },
  );

  assert.equal(actual, '이차원, 2025, 「백제 한성기 몽촌토성의 성격과 기능」, 『백제학보』 제53호, 백제학회.pdf');
});

it('default filename matches requested RISS thesis filename', () => {
  const actual = filename.renderFilename(
    {
      authors: ['이차원'],
      titleMain: '백제 한성기 몽촌토성의 축조 목적과 기능',
      publisher: '서울시립대학교 국사학과 석사학위논문',
      year: '2025',
      originalFilename: '000000035976_20260615105228',
    },
    filename.safeSettings(),
    { filename: '000000035976_20260615105228' },
  );

  assert.equal(
    actual,
    '이차원, 2025, 『백제 한성기 몽촌토성의 축조 목적과 기능』, 서울시립대학교 국사학과 석사학위논문.pdf',
  );
});

it('thesisDeptMode changes thesis publisher formatting', () => {
  const meta = {
    authors: ['백혜림'],
    titleMain: '禮山 伽倻寺址 伽藍 變遷 硏究',
    thesisInstitution: '서울시립대학교',
    thesisDept: '국사학과',
    thesisDegree: '석사학위논문',
    publisher: '서울시립대학교 국사학과 석사학위논문',
    year: '2025',
    originalFilename: 'article.pdf',
  };

  const actualPlain = filename.renderFilename(
    meta,
    Object.assign({}, filename.safeSettings(), { thesisDeptMode: 'plain' }),
  );
  assert.equal(actualPlain, '백혜림, 2025, 『禮山 伽倻寺址 伽藍 變遷 硏究』, 서울시립대학교 국사학과 석사학위논문.pdf');

  const actualNone = filename.renderFilename(
    meta,
    Object.assign({}, filename.safeSettings(), { thesisDeptMode: 'none' }),
  );
  assert.equal(actualNone, '백혜림, 2025, 『禮山 伽倻寺址 伽藍 變遷 硏究』, 서울시립대학교 석사학위논문.pdf');
});

it('article title and journal bracket modes change academic paper brackets', () => {
  const meta = {
    authors: ['문상필'],
    titleMain: '2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발',
    journalName: '한국인공지능교육학회 학술대회',
    volume: '2022한국인공지능교육학회동계학술대회2022.12',
    publisher: '한국인공지능교육학회',
    year: '2022',
    originalFilename: 'paper.pdf',
  };

  const actual = filename.renderFilename(
    meta,
    filename.safeSettings({
      titleBracketMode: 'angle',
      journalBracketMode: 'doubleAngle',
    }),
  );

  assert.equal(
    actual,
    '문상필, 2022, 〈2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발〉, ≪한국인공지능교육학회 학술대회≫ 2022한국인공지능교육학회동계학술대회2022.12, 한국인공지능교육학회.pdf',
  );
});

it('thesisTitleBracketMode changes thesis title brackets', () => {
  const meta = {
    authors: ['홍길동'],
    titleMain: '학위논문 제목',
    publisher: '서울대학교 석사학위논문',
    year: '2026',
    originalFilename: 'thesis.pdf',
  };

  const actualDefault = filename.renderFilename(meta, filename.safeSettings());
  assert.ok(actualDefault.includes('『학위논문 제목』'));

  const actualSingle = filename.renderFilename(meta, filename.safeSettings({ thesisTitleBracketMode: 'single' }));
  assert.ok(actualSingle.includes('「학위논문 제목」'));

  const actualAngle = filename.renderFilename(meta, filename.safeSettings({ thesisTitleBracketMode: 'angle' }));
  assert.ok(actualAngle.includes('〈학위논문 제목〉'));

  const actualDoubleAngle = filename.renderFilename(
    meta,
    filename.safeSettings({ thesisTitleBracketMode: 'doubleAngle' }),
  );
  assert.ok(actualDoubleAngle.includes('≪학위논문 제목≫'));

  const actualNone = filename.renderFilename(meta, filename.safeSettings({ thesisTitleBracketMode: 'none' }));
  assert.ok(actualNone.includes('학위논문 제목'));
  assert.ok(!actualNone.includes('『'));
  assert.ok(!actualNone.includes('』'));
  assert.ok(!actualNone.includes('「'));
  assert.ok(!actualNone.includes('」'));
});

it('default settings has includePages as false', () => {
  const settings = filename.safeSettings();
  assert.equal(settings.includePages, false);
});

it('default template does not end with pages field', () => {
  const lastToken = filename.DEFAULT_TEMPLATE[filename.DEFAULT_TEMPLATE.length - 1];
  assert.notEqual(lastToken?.value, 'pages');
});

it('renderFilename applies the byte budget only when asked', () => {
  const longMeta = Object.assign({}, fullMeta, {
    titleMain: '가'.repeat(120),
    titleSub: '',
  });
  const settings = filename.safeSettings();

  // 바이트 예산 없음 = Windows 경로: 문자 수 제한(180자)만 걸린다
  const unlimited = filename.renderFilename(longMeta, settings, { filename: 'a.pdf' });
  assert.ok(filename.byteLength(unlimited) > 255, '바이트 예산이 없으면 255바이트를 넘길 수 있어야 한다(기존 동작)');

  // 바이트 예산 지정 = macOS/리눅스 경로
  const capped = filename.renderFilename(
    longMeta,
    settings,
    { filename: 'a.pdf' },
    {
      maxBytes: MAX_FILENAME_BYTES,
    },
  );
  assert.ok(
    filename.byteLength(capped) <= MAX_FILENAME_BYTES,
    `상한 ${MAX_FILENAME_BYTES}바이트를 넘지 않아야 한다 (실제 ${filename.byteLength(capped)})`,
  );
  assert.ok(capped.endsWith('.pdf'), '확장자는 잘리지 않아야 한다');
});

it('byte budget leaves room for the extension', () => {
  const longMeta = Object.assign({}, fullMeta, { titleMain: '나'.repeat(200), titleSub: '' });
  const capped = filename.renderFilename(
    longMeta,
    filename.safeSettings(),
    { filename: 'a.pdf' },
    {
      maxBytes: 60,
    },
  );
  assert.ok(filename.byteLength(capped) <= 60);
  assert.ok(capped.endsWith('.pdf'));
});

it('download folder prefixes the filename and resolves {year}', () => {
  const meta = { authors: ['김영희'], titleMain: '제목', year: '2025', journalName: '학술지' };
  const withFolder = (downloadFolder: string, overrides?: object) =>
    filename.renderFilename(Object.assign({}, meta, overrides), filename.safeSettings({ downloadFolder }), {
      filename: 'a.pdf',
    });

  assert.ok(!withFolder('').includes('/'), '빈 설정이면 폴더를 붙이지 않는다');
  assert.ok(withFolder('논문').startsWith('논문/'));
  assert.ok(withFolder('논문/{year}').startsWith('논문/2025/'));
  // 연도를 모르면 그 조각만 빠진다
  assert.ok(withFolder('논문/{year}', { year: '' }).startsWith('논문/'));
  assert.ok(!withFolder('논문/{year}', { year: '' }).startsWith('논문//'));
});

it('download folder cannot escape the downloads directory', () => {
  const meta = { authors: ['김영희'], titleMain: '제목', year: '2025' };
  const folderOf = (downloadFolder: string) => {
    const rendered = filename.renderFilename(meta, filename.safeSettings({ downloadFolder }), { filename: 'a.pdf' });
    return rendered.slice(0, rendered.lastIndexOf('/') + 1);
  };

  assert.equal(folderOf('../../etc'), 'etc/', '상위 디렉터리 조각은 버린다');
  assert.equal(folderOf('/tmp/x'), 'tmp/x/', '절대경로는 상대경로가 된다');
  assert.equal(folderOf('..'), '', '..만 있으면 폴더 없음');
  assert.equal(folderOf('   '), '', '공백만 있으면 폴더 없음');
  assert.equal(filename.sanitizeFolderSegment('논문:정리*'), '논문 정리');
  assert.equal(filename.sanitizeFolderSegment('..'), '');
  assert.equal(filename.sanitizeFolderSegment('.'), '');
});

it('byte budget applies to the filename, not the folder path', () => {
  // OS 길이 제한은 경로 전체가 아니라 조각마다 걸린다.
  const meta = { authors: ['김'], titleMain: '가'.repeat(200), year: '2025' };
  const rendered = filename.renderFilename(
    meta,
    filename.safeSettings({ downloadFolder: '논문/{year}' }),
    { filename: 'a.pdf' },
    { maxBytes: MAX_FILENAME_BYTES },
  );
  const base = rendered.slice(rendered.lastIndexOf('/') + 1);

  assert.ok(rendered.startsWith('논문/2025/'));
  assert.ok(
    filename.byteLength(base) <= MAX_FILENAME_BYTES,
    `파일명 조각은 상한 이하여야 한다 (실제 ${filename.byteLength(base)})`,
  );
});

it('extension comes from the real file type, not the download script name', () => {
  assert.equal(filename.chooseExtension('ciSereArtiOrteDown.kci', { filename: 'ART1.pdf' }), '.pdf');
  assert.equal(filename.chooseExtension('download.do', { filename: 'download.do', mime: 'application/pdf' }), '.pdf');
  assert.equal(filename.chooseExtension('', { filename: 'report.hwp' }), '.hwp');
  assert.equal(filename.chooseExtension('view.jsp', { filename: 'view.jsp' }), '.pdf');
  const rendered = filename.renderFilename(
    Object.assign({}, fullMeta, { originalFilename: 'ciSereArtiOrteDown.kci' }),
    filename.safeSettings(),
    { filename: 'ART1.pdf', url: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci' },
  );
  assert.ok(rendered.endsWith('.pdf'), rendered);
});
