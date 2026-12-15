import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { parseJsonLd, extractFromJsonLdObject, hasScholarlyArticleJsonLd, jsonLdNodeTypes } from './json-ld';

it('그래프에서 단체보다 학술 문서를 우선하고 다양한 서지 형식을 읽는다', () => {
  expect(
    extractFromJsonLdObject({
      '@graph': [
        null,
        { '@type': 'Organization', name: '기관' },
        {
          '@type': 'ScholarlyArticle',
          headline: '유적 조사 연구',
          author: [{ name: ['홍길동', 3, '김철수'] }],
          publisher: '출판사',
          isPartOf: '고고학보',
          pagination: '12-18',
          datePublished: '2022-01-01',
        },
      ],
    }),
  ).toMatchObject({
    titleMain: '유적 조사 연구',
    authors: ['홍길동', '김철수'],
    publisher: '출판사',
    journalName: '고고학보',
    pageFirst: '12',
    pageLast: '18',
    year: '2022',
  });
});

it('해석할 학술 서지가 없는 노드를 건너뛴다', () => {
  expect(jsonLdNodeTypes(null)).toEqual([]);
  expect(jsonLdNodeTypes({ '@type': [null, 'Article'] })).toEqual(['Article']);
  expect(extractFromJsonLdObject(null)).toBeNull();
  expect(extractFromJsonLdObject([{ '@type': 'Organization', name: '기관' }, null])).toBeNull();
});

it('깨진 스크립트를 건너뛰고 그래프의 논문을 판정한다', () => {
  const doc = new DOMParser().parseFromString(
    '<script type="application/ld+json">{bad}</script><script type="application/ld+json">{"@graph":[null,{"@type":"ScholarlyArticle","name":"유적 조사 연구","author":"홍길동"}]}</script>',
    'text/html',
  );
  expect(hasScholarlyArticleJsonLd(doc)).toBe(true);
  expect(parseJsonLd(doc)).toMatchObject({ titleMain: '유적 조사 연구', authors: ['홍길동'] });
});

const htmlDoc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
it('JSON-LD @graph skips WebSite and Organization nodes without crashing or stealing titleMain', () => {
  const webSiteFirst = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: 'RISS' },
      { '@type': 'Organization', name: '한국문학회' },
      {
        '@type': 'ScholarlyArticle',
        headline: '실제 논문 제목',
        author: { '@type': 'Person', name: '홍길동' },
        datePublished: '2025',
      },
    ],
  })}</script></head><body></body></html>`;
  const document = htmlDoc(webSiteFirst);
  const parsed = parseJsonLd(document);
  assert.equal(parsed.titleMain, '실제 논문 제목');
  assert.deepEqual(parsed.authors, ['홍길동']);
  assert.equal(parsed.year, '2025');
});
