import assert from 'node:assert/strict';
import { it } from 'vitest';
import { parseJsonLd } from './json-ld';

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
