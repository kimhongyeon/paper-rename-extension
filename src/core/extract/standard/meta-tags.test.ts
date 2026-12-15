import { describe, expect, it } from 'vitest';
import { parseDublinCoreMetaTags, parseOpenGraphMetaTags } from './meta-tags';

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('페이지 메타태그 서지', () => {
  it('Open Graph 발행기관과 발행일을 일반 SEO 값보다 우선한다', () => {
    const page = doc(
      '<meta property="og:publisher" content="고고학회"><meta property="article:published_time" content="2023-04-02"><meta name="publisher" content="다른 기관"><meta name="date" content="2020">',
    );
    expect(parseOpenGraphMetaTags(page)).toMatchObject({ publisher: '고고학회', year: '2023' });
  });

  it('날짜가 연도가 아니면 발행 연도를 만들지 않는다', () => {
    expect(
      parseOpenGraphMetaTags(doc('<meta property="article:published_time" content="unknown">')).year,
    ).toBeUndefined();
    expect(parseOpenGraphMetaTags(doc('<meta name="date" content="unknown">')).year).toBeUndefined();
    expect(parseDublinCoreMetaTags(doc('<meta name="dc.date" content="unknown">')).year).toBeUndefined();
  });

  it('EPrints 논문에 권호가 빠져도 발행물을 추출하고 주소는 학술지로 쓰지 않는다', () => {
    const page = doc(
      '<meta name="eprints.type" content="article"><meta name="eprints.publication" content="Journal of Archaeology">',
    );
    expect(parseDublinCoreMetaTags(page)).toEqual({ journalName: 'Journal of Archaeology' });
    expect(parseDublinCoreMetaTags(doc('<meta name="dc.relation" content="https://example.org/article">'))).toEqual({});
  });
});
