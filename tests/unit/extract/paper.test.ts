// 4.3(PLAN.md 10.1): 휴리스틱 추출기(표 라벨·사이트 DOM·폴백)와 논문 추출 파이프라인.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  extractPaper,
  heuristicExtractor,
  paperExtractors,
  siteDomExtractor,
  tableLabelExtractor,
} from '../../../src/core/extract/paper';
import { fromSourced } from '../../../src/core/model/bib-item';
import { toPaperMetadata } from '../../../src/core/model/convert';

const docOf = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const input = (html: string) => ({ document: docOf(html), url: new URL('https://journal.example/a/1') });
const fixture = (name: string) => fs.readFileSync(`tests/fixtures/standard/${name}.html`, 'utf8');

describe('휴리스틱 추출기', () => {
  it('table-label: 라벨 표에서 읽는다', () => {
    const sourced = tableLabelExtractor.extract(
      input(
        `<table><tr><th>논문명</th><td>가야 토기의 지역성</td></tr><tr><th>저자</th><td>김가야</td></tr><tr><th>학술지명</th><td>영남고고학 12</td></tr></table>`,
      ),
    );
    expect(sourced?.title?.source).toBe('table-label');
    expect(fromSourced(sourced!)).toMatchObject({
      title: '가야 토기의 지역성',
      author: [{ literal: '김가야' }],
      containerTitle: '영남고고학',
      volume: '12',
    });
  });

  it('table-label: 학위논문 사항에 기관이 없으면 이어 붙인 문구를 발행기관으로 내지 않는다', () => {
    const item = fromSourced(tableLabelExtractor.extract(input(fixture('thesis-label-no-institution')))!);
    expect(item).toMatchObject({ type: 'thesis', department: '고고학과', genre: '석사학위논문' });
    expect(item.publisher).toBeUndefined();
  });

  it('site-adapter: 정해진 사이트에서만 돈다', () => {
    const html = `<div class="bookBriefInfo"><p class="bookTit">경운궁 흥덕전 연구</p><p class="writer"><a>홍길동</a></p></div>`;
    expect(siteDomExtractor('unknown').extract(input(html))).toBeNull();
    const item = fromSourced(siteDomExtractor('dCollection').extract(input(html))!);
    expect(item).toMatchObject({ title: '경운궁 흥덕전 연구', author: [{ literal: '홍길동' }] });
  });

  it('heuristic: 제목·저자·본문 연도·doi.org 링크', () => {
    const item = fromSourced(
      heuristicExtractor('unknown').extract(
        input(
          `<html><head><title>신라 왕릉의 구조</title></head><body><p class="author">이신라</p><p>2019년 발표</p><a href="https://doi.org/10.5555/abc">DOI</a></body></html>`,
        ),
      )!,
    );
    expect(item).toMatchObject({
      title: '신라 왕릉의 구조',
      author: [{ literal: '이신라' }],
      issued: { year: 2019 },
      DOI: '10.5555/abc',
    });
  });

  it('출처마다 추출기는 하나다', () => {
    const ids = paperExtractors('KCI').map((extractor) => extractor.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('extractPaper', () => {
  it('표 라벨은 citation_*보다 낮다(쪽수)', () => {
    const { item, sourced } = extractPaper(input(fixture('pages-label-vs-highwire')), 'unknown');
    expect(item.page).toBe('101-130');
    expect(sourced.page?.source).toBe('highwire');
  });

  it('학위논문: 수여 기관은 학위논문 사항을, 기관이 없으면 citation_publisher를 쓴다', () => {
    const withInstitution = toPaperMetadata(extractPaper(input(fixture('thesis-label-vs-highwire')), 'unknown').item);
    expect(withInstitution).toMatchObject({ thesisInstitution: '한국대학교', thesisDegree: '석사학위논문' });
    const without = toPaperMetadata(extractPaper(input(fixture('thesis-label-no-institution')), 'unknown').item);
    expect(without).toMatchObject({
      thesisInstitution: '한국대학교',
      thesisDept: '고고학과',
      publisher: '한국대학교 고고학과 석사학위논문',
    });
  });

  it('여러 COinS가 있는 참고문헌 목록에서 첫 항목을 이 페이지의 글로 읽지 않는다', () => {
    const { item } = extractPaper(input(fixture('coins-reference-list')), 'unknown');
    expect(item.title).not.toBe('가야 토기의 지역성');
    expect(item.containerTitle).toBeUndefined();
  });
});
