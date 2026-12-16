// 3.2(PLAN.md 9.1): 기존 두 메타데이터 → BibItem. 입력은 실제 추출기가 e2e 픽스처에서 만든 값을 쓴다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  fromPaperMetadata,
  fromReportContext,
  issuedFrom,
  namesFrom,
  pageFrom,
  toPaperMetadata,
  thesisGenre,
} from './convert';

import * as extractors from '../extract/report/page-extractors';
import { extractPaperMetadata } from '../extract/paper-document';

const extract = (html: string, url: string) =>
  extractPaperMetadata(new DOMParser().parseFromString(html, 'text/html'), url);
const fixture = (name: string) => fs.readFileSync(`e2e/fixtures/${name}.html`, 'utf8');

describe('fromPaperMetadata', () => {
  it('학술지 논문(RISS 픽스처): 부제·권호·쪽을 옮긴다', () => {
    const url = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A';
    expect(fromPaperMetadata(extract(fixture('riss'), url))).toEqual({
      type: 'article-journal',
      title: '근대 문학의 매체성과 독자',
      subtitle: '잡지 문화를 중심으로',
      author: [{ literal: '김영희' }, { literal: '박철수' }],
      issued: { year: 2025 },
      containerTitle: '한국문학연구',
      volume: '42',
      issue: '3',
      page: '15-42',
      publisher: '한국문학회',
      URL: url,
      // 4.14: 입력을 런타임 파이프라인으로 만든다. 파이프라인은 페이지 글의 언어를 남긴다(4.4).
      language: 'ko',
    });
  });

  it('학위논문(RISS 학위논문 DOM): type thesis, 수여 기관이 발행기관, 학위는 genre로', () => {
    const html = `<html><head><title>학위논문 제목</title></head><body>
      <section id="thesisInfoDiv"><h3 class="title">학위논문 제목</h3><ul>
      <li><span class="strong">저자</span> 홍길동</li>
      <li><span class="strong">학위논문사항</span> 한국대학교 일반대학원, 고고학과, 국내석사, 2025</li>
      <li><span class="strong">발행년도</span> 2025</li></ul></section></body></html>`;
    const item = fromPaperMetadata(
      extract(html, 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09'),
    );
    expect(item.type).toBe('thesis');
    expect(item.title).toBe('학위논문 제목');
    expect(item.author).toEqual([{ literal: '홍길동' }]);
    expect(item.genre).toBe('석사학위논문');
    expect(item.publisher).toMatch(/한국대학교/);
    expect(item.containerTitle).toBeUndefined();
  });

  it('빈 값은 필드를 만들지 않는다', () => {
    expect(fromPaperMetadata({ titleMain: '제목', authors: [], doi: '' })).toEqual({ type: 'unknown', title: '제목' });
    expect(fromPaperMetadata(null)).toEqual({ type: 'unknown' });
  });
});

describe('fromReportContext', () => {
  it('보고서 컨텍스트: reportTitle → title, agency → publisher, type report', () => {
    expect(
      fromReportContext({
        reportTitle: '울산 서하리 240-1번지 유적',
        year: '2023',
        agency: '(재)한울문화유산연구원',
        permitNumber: '2022-0123',
        siteName: '서하리 유적',
        province: '울산',
        district: '울주군',
        submittedDate: '2023-05-01',
        sequenceNumber: '2',
        attachmentTitle: '도판',
        pageUrl: 'https://www.heritage.go.kr/x',
      }),
    ).toEqual({
      type: 'report',
      title: '울산 서하리 240-1번지 유적',
      issued: { year: 2023 },
      publisher: '(재)한울문화유산연구원',
      permitNumber: '2022-0123',
      siteName: '서하리 유적',
      province: '울산',
      district: '울주군',
      submittedDate: '2023-05-01',
      sequenceNumber: '2',
      attachmentTitle: '도판',
      URL: 'https://www.heritage.go.kr/x',
    });
  });

  it('보고서 페이지 표에서 읽은 사실도 그대로 옮긴다(실제 추출기)', () => {
    const doc = new DOMParser().parseFromString(
      `<table><tr><th>보고서명</th><td>경주 월성 발굴조사 보고서</td></tr><tr><th>발행기관</th><td>국립경주문화유산연구소</td></tr><tr><th>발행년도</th><td>2021</td></tr></table>`,
      'text/html',
    );
    const facts = extractors.extractTableFactsFromDocument(doc);
    const item = fromReportContext(facts);
    expect(item.type).toBe('report');
    expect(item.title).toBe(facts.reportTitle);
    expect(item.publisher).toBe(facts.agency);
    expect(item.issued).toEqual({ year: 2021 });
  });

  it('연도가 없으면 제출일의 연도를 쓴다', () => {
    expect(fromReportContext({ reportTitle: 'x', submittedDate: '2020.03.04' }).issued).toEqual({ year: 2020 });
  });
});

describe('helpers', () => {
  it('namesFrom은 이름을 나누지 않는다', () => {
    expect(namesFrom(['Gil-dong Hong', ' 김영희 ', ''])).toEqual([{ literal: 'Gil-dong Hong' }, { literal: '김영희' }]);
  });
  it('issuedFrom은 연·월·일을 읽는다', () => {
    expect(issuedFrom('2023-05-01')).toEqual({ year: 2023, month: 5, day: 1 });
    expect(issuedFrom('2023년 5월')).toEqual({ year: 2023, month: 5 });
    expect(issuedFrom('미상')).toBeUndefined();
  });
  it('pageFrom', () => {
    expect(pageFrom('15', '42')).toBe('15-42');
    expect(pageFrom('15', '15')).toBe('15');
    expect(pageFrom('', '42')).toBe('');
  });
});

describe('toPaperMetadata (4.3)', () => {
  it('학술지 논문: 칸을 되돌리고 빈 칸은 만들지 않는다', () => {
    expect(
      toPaperMetadata({
        type: 'article-journal',
        title: '고구려 산성',
        subtitle: '축조 기법',
        author: [{ literal: '홍길동' }, { given: 'Gil-dong', family: 'Hong' }],
        issued: { year: 2024, month: 5 },
        containerTitle: '고구려발해연구',
        volume: '12',
        page: '15-42',
        DOI: '10.1/x',
      }),
    ).toEqual({
      titleMain: '고구려 산성',
      titleSub: '축조 기법',
      authors: ['홍길동', 'Gil-dong Hong'],
      year: '2024',
      journalName: '고구려발해연구',
      volume: '12',
      pageFirst: '15',
      pageLast: '42',
      doi: '10.1/x',
    });
  });

  it('학위논문: 수여 기관·학과·학위로 나누고 publisher는 이어 붙인다. 다시 바꾸면 같은 BibItem', () => {
    const item = {
      type: 'thesis' as const,
      title: '읍성',
      publisher: '한국대학교',
      department: '사학과',
      genre: '석사학위논문',
    };
    const meta = toPaperMetadata(item);
    expect(meta).toMatchObject({
      thesisInstitution: '한국대학교',
      thesisDept: '사학과',
      thesisDegree: '석사학위논문',
      publisher: '한국대학교 사학과 석사학위논문',
    });
    expect(fromPaperMetadata(meta)).toEqual(item);
    const noInstitution = toPaperMetadata({ type: 'thesis', department: '고고학과', genre: '석사학위논문' });
    expect(noInstitution.publisher).toBe('고고학과 석사학위논문');
    expect(noInstitution.thesisInstitution).toBeUndefined();
  });
  it('4.4: 페이지 글의 언어(language)를 옮기고 되돌린다', () => {
    const item = { type: 'article-journal' as const, title: 'Roman Concrete', containerTitle: 'JAS', language: 'en' };
    expect(toPaperMetadata(item).language).toBe('en');
    expect(fromPaperMetadata(toPaperMetadata(item))).toEqual(item);
  });
});

it('학위 이름을 보존하고 누락된 서지를 만들어 내지 않는다', () => {
  expect(namesFrom('Kim')).toEqual([{ literal: 'Kim' }]);
  expect(namesFrom(null)).toEqual([]);
  expect(thesisGenre('석사')).toBe('석사학위논문');
  expect(thesisGenre('PhD')).toBe('PhD');
  expect(fromReportContext(null)).toEqual({ type: 'report' });
});
