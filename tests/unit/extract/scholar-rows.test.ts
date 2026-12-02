// 4.8(PLAN.md 10.4): 구글 스칼라 결과 행 읽기.
// 픽스처(tests/fixtures/list/google-scholar-results.html)는 실제 결과 화면의 모양(V29)을 따라 손으로 만든 것이다.
// 기준은 tests/helpers/legacy-scholar-rules(4.8 전 행 읽기를 얼려 둔 사본)다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseScholarResultRow } from '../../../src/legacy/paper/metadata';
import { scholarListRowFor } from '../../../src/core/extract/sites/scholar-row';
import { legacyIsGoogleScholarHost, legacyParseScholarResultRow } from '../../helpers/legacy-scholar-rules';

const PAGE_URL = 'https://scholar.google.com/scholar?hl=ko&q=x';
const doc = new DOMParser().parseFromString(
  fs.readFileSync(path.resolve('tests/fixtures/list/google-scholar-results.html'), 'utf8'),
  'text/html',
);
const rows = Array.from(doc.querySelectorAll('.gs_r'));
const row = (id: string) => doc.getElementById(id) as Element;

/** 4.8에서 행 읽기가 일부러 달라지는 행(영어 규칙·잘림). 나머지는 4.8 전과 같아야 한다. */
const CHANGED_IN_4_8 = new Set<string>();

describe('구글 스칼라 결과 행이 4.8 전과 같다', () => {
  it('픽스처에 행이 10개 있다', () => {
    expect(rows.map((r) => r.id)).toHaveLength(10);
  });
  for (const element of rows) {
    if (CHANGED_IN_4_8.has(element.id)) continue;
    it(element.id, () => {
      expect(parseScholarResultRow(element, PAGE_URL)).toEqual(legacyParseScholarResultRow(element, PAGE_URL));
    });
  }
});

describe('구글 스칼라 결과 행', () => {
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

  it('경로 프록시(/_Lib_Proxy_Url/…)의 스칼라 화면도 결과 행을 읽는다(4.8에서 달라짐, 결정)', () => {
    const url = 'https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://scholar.google.com/scholar?q=x';
    expect(legacyIsGoogleScholarHost(new URL(url).hostname)).toBe(false);
    expect(scholarListRowFor(url)).toEqual({ row: '.gs_r, .gs_scl, .gs_or', title: '.gs_rt, h3', byline: '.gs_a' });
  });
});
