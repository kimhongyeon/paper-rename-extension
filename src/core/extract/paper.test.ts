// 4.3(PLAN.md 10.1): 휴리스틱 추출기(표 라벨·사이트 DOM·폴백)와 논문 추출 파이프라인.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractPaper, heuristicExtractor, paperExtractors, siteDomExtractor, tableLabelExtractor } from './paper';
import { fromSourced } from '../model/bib-item';
import { toPaperMetadata } from '../model/convert';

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

  it('KCI 인용문은 확인된 칸만 상세 화면 값을 덮고 빠진 저자는 보존한다', () => {
    const html = `<h1 id="artiTitle">상세 화면 제목</h1><div class="author">김연구</div>
      <pre>title={인용문 제목} year={2024}</pre>`;
    const result = siteDomExtractor('KCI').extract(input(html));
    expect(result).not.toBeNull();
    expect(fromSourced(result!)).toMatchObject({
      title: '인용문 제목',
      author: [{ literal: '김연구' }],
      issued: { year: 2024 },
    });
  });

  it('인용문 저자 칸이 안내 문구뿐이면 상세 화면 저자를 지우지 않는다', () => {
    const html =
      '<h1 id="artiTitle">유적 조사 연구</h1><div class="author">김연구</div>' +
      '<pre>author={Copyright 2024 All rights reserved} title={인용문 제목}</pre>';
    const result = siteDomExtractor('KCI').extract(input(html));
    expect(fromSourced(result!)).toMatchObject({ title: '인용문 제목', author: [{ literal: '김연구' }] });
  });

  it('명시적으로 인용문 모듈만 쓰는 어댑터는 상세 DOM의 저자를 임의로 추가하지 않는다', () => {
    const page = input('<div class="author">다른 논문 저자</div><pre>title={인용문 제목}</pre>');
    const result = siteDomExtractor('unknown').extract({
      ...page,
      adapter: { id: 'custom', kind: 'paper', domains: ['journal.example'], modules: ['kci-citation'] },
    });
    expect(fromSourced(result!)).toMatchObject({ title: '인용문 제목' });
    expect(fromSourced(result!).author).toBeUndefined();
  });

  it('상세 DOM 모듈만 켠 어댑터는 화면의 인용문으로 제목을 덮어쓰지 않는다', () => {
    const page = input('<h1 id="artiTitle">상세 화면 제목</h1><pre>title={다른 인용문 제목}</pre>');
    const result = siteDomExtractor('unknown').extract({
      ...page,
      adapter: { id: 'custom', kind: 'paper', domains: ['journal.example'], modules: ['kci-dom'] },
    });
    expect(fromSourced(result!)).toMatchObject({ title: '상세 화면 제목' });
  });

  it('본문이 없는 XML 문서도 문서 요소의 KCI 인용문을 읽는다', () => {
    const document = new DOMParser().parseFromString(
      '<article>title={XML 논문 제목} year={2024}</article>',
      'application/xml',
    );
    const result = siteDomExtractor('KCI').extract({ document, url: new URL('https://www.kci.go.kr/article') });
    expect(fromSourced(result!)).toMatchObject({ title: 'XML 논문 제목', issued: { year: 2024 } });
  });

  it('문서 요소도 없는 빈 문서에서는 인용문을 만들어내지 않는다', () => {
    const document = window.document.implementation.createDocument(null, '', null);
    Object.defineProperties(document, { body: { value: null }, documentElement: { value: null } });
    expect(siteDomExtractor('KCI').extract({ document, url: new URL('https://www.kci.go.kr/article') })).toBeNull();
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
  it('명시된 페이지 언어는 어댑터 언어보다 우선하고 없으면 어댑터 언어를 쓴다', () => {
    const page = input('<h1>Archaeological survey</h1>');
    const adapter = { id: 'custom', kind: 'paper' as const, domains: ['journal.example'], language: 'en' as const };
    expect(extractPaper({ ...page, adapter }, 'unknown').item.language).toBe('en');
    expect(extractPaper({ ...page, adapter, language: 'ko' }, 'unknown').item.language).toBe('ko');
  });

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
