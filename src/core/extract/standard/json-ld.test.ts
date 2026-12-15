import { describe, expect, it } from 'vitest';
import { extractFromJsonLdObject, hasJsonLdFields, jsonLdNodeTypes, parseJsonLd } from './json-ld';

describe('JSON-LD 서지 추출 경계', () => {
  it('기관·사람 노드는 제외하고 저자가 비어 있으면 서지로 판단하지 않는다', () => {
    expect(extractFromJsonLdObject({ '@type': 'Organization', name: '발행기관' })).toBeNull();
    expect(hasJsonLdFields({ authors: [] })).toBe(false);
    expect(jsonLdNodeTypes({})).toEqual([]);
    expect(jsonLdNodeTypes({ '@type': ['Article', null] })).toEqual(['Article']);
  });

  it('잘못된 저자·발행기관과 페이지 값은 제목만 보존한다', () => {
    expect(
      extractFromJsonLdObject({
        '@type': 'Article',
        headline: 'Ancient pottery study',
        author: [null, 42, { name: false }],
        publisher: 42,
        isPartOf: 42,
        pagination: 'unknown',
      }),
    ).toEqual({ titleMain: 'Ancient pottery study', titleSub: '' });
  });

  it('이름 배열의 문자열 저자만 읽고 페이지 범위가 없으면 이미 받은 쪽을 유지한다', () => {
    expect(
      extractFromJsonLdObject({
        '@type': 'Article',
        headline: 'Ancient pottery study',
        author: { name: ['Jane Smith', 3] },
        pageStart: 'p.12',
        pagination: 'unknown',
      }),
    ).toMatchObject({ titleMain: 'Ancient pottery study', authors: ['Jane Smith'], pageFirst: '12' });
  });

  it('손상된 스크립트를 건너뛰고 뒤의 서지를 읽는다', () => {
    const doc = document.implementation.createHTMLDocument('');
    for (const text of ['{invalid', JSON.stringify({ '@type': 'Article', name: '유적 조사 연구' })]) {
      const script = doc.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = text;
      doc.body.append(script);
    }
    expect(parseJsonLd(doc)).toMatchObject({ titleMain: '유적 조사 연구' });
  });
});
