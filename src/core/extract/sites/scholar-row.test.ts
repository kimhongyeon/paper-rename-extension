// 4.8(PLAN.md 10.4): 구글 스칼라 결과 행 읽기.
// 픽스처(tests/fixtures/list/google-scholar-results.html)는 실제 결과 화면의 모양(V29)을 따라 손으로 만든 것이다.
// 기준은 tests/helpers/frozen-scholar-rules(4.8 전 행 읽기를 얼려 둔 사본)다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseScholarResultRow } from './result-rows';
import { readScholarRow, scholarListRowFor } from './scholar-row';
import { legacyIsGoogleScholarHost, legacyParseScholarResultRow } from '../../../../tests/helpers/frozen-scholar-rules';

const PAGE_URL = 'https://scholar.google.com/scholar?hl=ko&q=x';
const doc = new DOMParser().parseFromString(
  fs.readFileSync(path.resolve('tests/fixtures/list/google-scholar-results.html'), 'utf8'),
  'text/html',
);
const rows = Array.from(doc.querySelectorAll('.gs_r'));
const row = (id: string) => doc.getElementById(id) as Element;

/** 4.8에서 행 읽기가 일부러 달라지는 행(영어 규칙·잘림). 나머지는 4.8 전과 같아야 한다. */
const CHANGED_IN_4_8 = new Set<string>(['en-parallel']);

describe('구글 스칼라 결과 행이 4.8 전과 같다', () => {
  it('픽스처에 행이 10개 있다', () => {
    expect(rows.map((r) => r.id)).toHaveLength(10);
  });
  for (const element of rows) {
    if (CHANGED_IN_4_8.has(element.id)) continue;
    it(element.id, () => {
      // 4.8에서 행마다 language(정리 규칙을 고른다)와 truncatedFields(줄여 보인 칸)를 더했다. 그 밖의 값은 같아야 한다.
      expect({
        ...parseScholarResultRow(element, PAGE_URL),
        language: undefined,
        truncatedFields: undefined,
      }).toEqual(legacyParseScholarResultRow(element, PAGE_URL));
    });
  }
});

describe('구글 스칼라 결과 행', () => {
  it('제목이 없으면 읽지 않고 저자줄이 없으면 제목만 보존한다', () => {
    const rule = scholarListRowFor(PAGE_URL)!;
    const element = document.createElement('div');
    expect(readScholarRow(element, rule)).toBeUndefined();
    const heading = document.createElement('h3');
    heading.className = 'gs_rt';
    heading.textContent = 'A Result';
    element.append(heading);
    expect(readScholarRow(element, rule)).toMatchObject({ title: 'A Result', authors: [], journal: '', year: '' });
  });

  it('학술지 자리에 연도만 있으면 학술지로 오인하지 않는다', () => {
    const rule = scholarListRowFor(PAGE_URL)!;
    const element = document.createElement('div');
    const heading = document.createElement('h3');
    heading.className = 'gs_rt';
    heading.textContent = 'A Result';
    const byline = document.createElement('div');
    byline.className = 'gs_a';
    byline.textContent = 'J Smith - 2023 - example.com';
    element.append(heading, byline);
    expect(readScholarRow(element, rule)).toMatchObject({ authors: ['J Smith'], journal: '', year: '2023' });
  });

  it('국내 행: 겹친 배지를 떼고, nbsp 저자줄과 학술지 없는 줄을 읽는다', () => {
    expect(parseScholarResultRow(row('ko-basic'), PAGE_URL)).toMatchObject({
      titleMain: '백제 국가 출현기 취락과 주변 정치체',
      authors: ['송가람'],
      journalName: '숭실사학',
      year: '2025',
    });
    expect(parseScholarResultRow(row('ko-no-journal'), PAGE_URL)).toMatchObject({
      titleMain: '백제 국가 성립기의 토기변화상',
      titleSub: '풍납토성 출토품을 중심으로',
      authors: ['신다솜'],
      journalName: '',
      year: '2016',
    });
    expect(parseScholarResultRow(row('ko-citation'), PAGE_URL)).toMatchObject({
      authors: ['신보람'],
      journalName: '중부고고학회 학술발표회',
      year: '2011',
    });
  });
});

describe('행마다 언어를 정한다(4.8)', () => {
  it('한글이 보이면 ko, 아니면 정하지 않는다(문서의 lang="ko"는 스칼라 화면의 언어라 보지 않는다)', () => {
    expect(doc.documentElement.lang).toBe('ko');
    for (const id of ['ko-basic', 'ko-no-journal', 'ko-pdf', 'ko-citation'])
      expect(parseScholarResultRow(row(id), PAGE_URL).language, id).toBe('ko');
    for (const id of ['en-basic', 'en-truncated-authors', 'en-parallel', 'en-pdf'])
      expect(parseScholarResultRow(row(id), PAGE_URL).language, id).toBe('und');
  });

  it('영어 행은 범용 규칙: 학술지의 괄호·제목의 등호와 괄호를 남긴다(4.8 전에는 한국어 규칙이 학술지 괄호를 뗐다)', () => {
    expect(parseScholarResultRow(row('en-parallel'), PAGE_URL)).toMatchObject({
      titleMain: 'Energy = mass',
      titleSub: 'revisiting a classic result (with corrections)',
      authors: ['J Smyth', 'P Brown'],
      journalName: 'Physics Letters (B)',
      year: '2019',
    });
    expect(legacyParseScholarResultRow(row('en-parallel'), PAGE_URL).journalName).toBe('Physics Letters');
  });

  it('영어 저자는 이니셜+성 그대로 한 명씩(쉼표로만 나눈다)', () => {
    expect(parseScholarResultRow(row('en-basic'), PAGE_URL).authors).toEqual(['M Torrin', 'G Pollan', 'Q Lee']);
  });
});

describe('줄여 보인 저자·학술지(4.8)', () => {
  it('저자 목록 끝의 "…"와 학술지 끝의 " …"를 표시로 남기고, 값에는 "…"를 넣지 않는다', () => {
    const authors = parseScholarResultRow(row('en-truncated-authors'), PAGE_URL);
    expect(authors.authors).toEqual(['AW Senna', 'R Evers', 'J Jumpe', 'J Kirkman', 'L Sifra']);
    expect(authors.journalName).toBe('Nature');
    expect(authors.truncatedFields).toEqual(['authors']);

    const journal = parseScholarResultRow(row('en-truncated-journal'), PAGE_URL);
    expect(journal.journalName).toBe('International journal of');
    expect(journal.truncatedFields).toEqual(['authors', 'journalName']);

    const short = parseScholarResultRow(row('en-truncated-journal-short'), PAGE_URL);
    expect(short.journalName).toBe('Nature');
    expect(short.truncatedFields).toEqual(['journalName']);
    expect(short.titleMain).toContain('(ESM)');
  });

  it('잘리지 않은 행에는 표시가 없다', () => {
    for (const id of ['ko-basic', 'ko-no-journal', 'en-basic', 'en-parallel', 'en-pdf'])
      expect(parseScholarResultRow(row(id), PAGE_URL).truncatedFields, id).toBeUndefined();
  });
});

describe('결과 행을 읽는 화면(4.8: 호스트 정규식 → 어댑터의 listRow)', () => {
  const SAME = [
    'https://scholar.google.com/scholar?q=x',
    'https://scholar.google.co.kr/scholar?hl=ko&q=x',
    'https://scholar.google.de/',
    'https://scholar-google-com.libproxy.univ.ac.kr/scholar?q=x',
    'https://scholar.google.com.libproxy.univ.ac.kr/scholar?q=x',
    'https://scholar.googleusercontent.com/scholar?q=cache:x',
    'https://www.google.com/search?q=x',
    'https://www.riss.kr/search/Search.do',
    'https://journal.example.org/article/1',
  ];
  it.each(SAME)('%s: 4.8 전과 같다', (url) => {
    expect(Boolean(scholarListRowFor(url))).toBe(legacyIsGoogleScholarHost(new URL(url).hostname));
  });

  it('주소 쿼리에 스칼라 주소가 든 다른 사이트도 listRow를 받는다(4.8에서 달라짐: 행 선택자 .gs_r가 없어 실제로는 읽지 않는다)', () => {
    const url = 'https://redirect.example.com/go?url=https://scholar.google.com/scholar?q=x';
    expect(legacyIsGoogleScholarHost(new URL(url).hostname)).toBe(false);
    expect(scholarListRowFor(url)).toBeDefined();
  });

  it('경로 프록시(/_Lib_Proxy_Url/…)의 스칼라 화면도 결과 행을 읽는다(4.8에서 달라짐, 결정)', () => {
    const url = 'https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://scholar.google.com/scholar?q=x';
    expect(legacyIsGoogleScholarHost(new URL(url).hostname)).toBe(false);
    expect(scholarListRowFor(url)).toEqual({ row: '.gs_r, .gs_scl, .gs_or', title: '.gs_rt, h3', byline: '.gs_a' });
  });
});

it('저자 선택자가 없는 규칙은 제목만 읽는다', () => {
  const element = new DOMParser().parseFromString(
    '<div><h3>A Result</h3><div class="author">J Smith</div></div>',
    'text/html',
  ).body.firstElementChild!;
  expect(readScholarRow(element, { row: 'div', title: 'h3' })).toEqual({
    title: 'A Result',
    authors: [],
    journal: '',
    year: '',
    truncated: [],
  });
});

it('너무 긴 저자 조각은 버리고 연도 없는 학술지는 그대로 보존한다', () => {
  const element = new DOMParser().parseFromString('<div><h3>Pottery</h3><div class="authors"></div></div>', 'text/html')
    .body.firstElementChild!;
  const byline = `J Smith, ${'A'.repeat(41)} - Archaeology Quarterly - example.org`;
  element.querySelector('.authors')!.textContent = byline;
  expect(readScholarRow(element, { row: 'div', title: 'h3', byline: '.authors' })).toMatchObject({
    authors: ['J Smith'],
    journal: 'Archaeology Quarterly',
    year: '',
  });
});

it('저자와 출처만 있는 줄에서 연도를 지어내지 않는다', () => {
  const element = new DOMParser().parseFromString(
    '<div><h3>Pottery</h3><div class="authors">J Smith - example.org</div></div>',
    'text/html',
  ).body.firstElementChild!;
  expect(readScholarRow(element, { row: 'div', title: 'h3', byline: '.authors' })).toMatchObject({
    authors: ['J Smith'],
    journal: '',
    year: '',
  });
});
