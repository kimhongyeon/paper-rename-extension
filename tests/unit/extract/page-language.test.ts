// 4.4(PLAN.md 10.2): 페이지 글의 언어. 추출 규칙(한국어 / 그 밖)을 고른다.
import { describe, expect, it } from 'vitest';
import { detectPageLanguage, isKoreanLanguage } from '../../../src/core/extract/page-language';
import { extractPaper } from '../../../src/core/extract/paper';

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('detectPageLanguage', () => {
  it('등록된 국내 사이트는 페이지 내용과 상관없이 ko', () => {
    expect(detectPageLanguage(doc('<html lang="en"><title>Roman Concrete</title></html>'), 'KCI')).toBe('ko');
  });
  it('제목 후보에 한글이 있으면 ko(lang이 없거나 틀려도)', () => {
    expect(detectPageLanguage(doc('<html><title>고분 연구</title></html>'), 'unknown')).toBe('ko');
    expect(detectPageLanguage(doc('<html lang="en"><meta name="citation_title" content="고분 연구"></html>'))).toBe(
      'ko',
    );
    expect(detectPageLanguage(doc('<html lang="en"><meta property="og:title" content="고분 연구"></html>'))).toBe('ko');
  });
  it('선언된 언어가 한국어면 영어 제목이어도 ko', () => {
    expect(detectPageLanguage(doc('<html lang="ko"><title>Roman Concrete</title></html>'))).toBe('ko');
    expect(
      detectPageLanguage(
        doc('<html><meta name="citation_language" content="kor"><title>Roman Concrete</title></html>'),
      ),
    ).toBe('ko');
    expect(
      detectPageLanguage(doc('<html><meta name="DC.Language" content="Korean"><title>Roman Concrete</title></html>')),
    ).toBe('ko');
  });
  it('그 밖에는 선언된 언어의 첫 하위 태그, 선언이 없으면 und', () => {
    expect(detectPageLanguage(doc('<html lang="en-US"><title>Roman Concrete</title></html>'))).toBe('en');
    expect(detectPageLanguage(doc('<html lang="de"><title>Römischer Beton</title></html>'))).toBe('de');
    expect(detectPageLanguage(doc('<html><title>Roman Concrete</title></html>'))).toBe('und');
  });
  it('isKoreanLanguage', () => {
    expect(['ko', 'ko-KR', 'kor', 'Korean'].map(isKoreanLanguage)).toEqual([true, true, true, true]);
    expect(['en', 'und', '', undefined].map(isKoreanLanguage)).toEqual([false, false, false, false]);
  });
});

describe('extractPaper의 language', () => {
  const english = doc(
    '<html lang="en"><meta name="citation_title" content="Roman Concrete"><meta name="citation_author" content="John Smith"></html>',
  );
  it('정한 언어를 결과 서지에 남긴다', () => {
    expect(extractPaper({ document: english, url: new URL('https://example.org/a') }, 'unknown').item.language).toBe(
      'en',
    );
  });
  it('부르는 쪽이 준 언어, 그다음 어댑터의 언어가 문서보다 앞선다', () => {
    const url = new URL('https://example.org/a');
    expect(extractPaper({ document: english, url, language: 'ko' }, 'unknown').item.language).toBe('ko');
    const adapter = { id: 'x', kind: 'paper' as const, domains: ['example.org'], language: 'ja' };
    expect(extractPaper({ document: english, url, adapter }, 'unknown').item.language).toBe('ja');
  });
});

describe('detectPageLanguage: 학술지·발행기관', () => {
  it('제목이 영어여도 학술지·발행기관에 한글이 있으면 ko(국내 학회지의 영어 논문)', () => {
    expect(
      detectPageLanguage(
        doc('<html><title>Iron Age Forts</title><meta name="citation_journal_title" content="한국고고학보"></html>'),
      ),
    ).toBe('ko');
    expect(
      detectPageLanguage(
        doc('<html lang="en"><title>Iron Age Forts</title><meta name="DC.Publisher" content="한국고고학회"></html>'),
      ),
    ).toBe('ko');
  });
  it('저자 이름의 한글은 보지 않는다', () => {
    expect(
      detectPageLanguage(
        doc(
          '<html lang="en"><title>Iron Age Forts</title><meta name="citation_author" content="Kim Minsu 김민수"></html>',
        ),
      ),
    ).toBe('en');
  });
});

describe('4.5: 파이프라인이 사이트 어댑터를 넘긴다', () => {
  const pipeline = async (url: string) => {
    const metadata = (await import('../../../src/legacy/paper/metadata')) as unknown as {
      extractFromDocumentPipeline(d: Document, u: string): Record<string, unknown>;
    };
    return metadata.extractFromDocumentPipeline(
      doc(
        '<html lang="en"><meta name="citation_title" content="Roman Concrete"><meta name="citation_author" content="Smith, John"></html>',
      ),
      url,
    );
  };
  it('legacy 출처 이름이 없는 국내 등록 사이트(국회도서관)도 어댑터의 언어(ko)를 쓴다', async () => {
    expect(await pipeline('https://dl.nanet.go.kr/detail/KDMT1')).toMatchObject({ language: 'ko', source: 'unknown' });
  });
  it('구글 스칼라 어댑터는 언어를 정하지 않아 문서로 판정한다', async () => {
    expect(await pipeline('https://scholar.google.com/x')).toMatchObject({ language: 'en' });
  });
});
