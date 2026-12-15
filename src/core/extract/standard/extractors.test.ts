// 4.2(PLAN.md 10.1): 표준 추출기 하나하나.
import { describe, expect, it } from 'vitest';
import {
  bibtexExtractor,
  sourcedFromFields,
  coinsExtractor,
  dublinCoreExtractor,
  extractStandard,
  highwireExtractor,
  jsonLdExtractor,
  openGraphExtractor,
  risExtractor,
} from './extractors';
import { fromSourced } from '../../model/bib-item';
import type { Extractor } from '../types';
import { isScholarlyPage, singleScholarlyFrame } from '../scholarly';

const input = (head: string, body = '') => ({
  document: new DOMParser().parseFromString(`<html><head>${head}</head><body>${body}</body></html>`, 'text/html'),
  url: new URL('https://journal.example/a/1'),
});
const run = (extractor: Extractor, head: string, body = '') => {
  const sourced = extractor.extract(input(head, body));
  return sourced ? fromSourced(sourced) : null;
};

describe('표준 추출기', () => {
  it('highwire: citation_* 와 citation_doi, 유형은 모르면 unknown', () => {
    const item = run(
      highwireExtractor,
      `<meta name="citation_title" content="고구려 산성의 축조 기법"><meta name="citation_author" content="홍길동">
       <meta name="citation_journal_title" content="고구려발해연구"><meta name="citation_doi" content="https://doi.org/10.1234/ABC">`,
    );
    expect(item).toMatchObject({
      type: 'unknown',
      title: '고구려 산성의 축조 기법',
      containerTitle: '고구려발해연구',
      DOI: '10.1234/ABC',
    });
    expect(highwireExtractor.extract(input(''))).toBeNull();
  });

  it('dublin-core: DC.* 와 dc.identifier의 DOI', () => {
    const item = run(
      dublinCoreExtractor,
      `<meta name="DC.title" content="백제 토기"><meta name="dc.identifier" content="doi:10.5555/xyz">`,
    );
    expect(item).toMatchObject({ title: '백제 토기', DOI: '10.5555/xyz' });
  });

  it('opengraph: og:site_name을 학술지로, 일반 SEO 저자는 OG가 비운 칸만', () => {
    const item = run(
      openGraphExtractor,
      `<meta property="og:title" content="신라 금관 연구"><meta property="og:site_name" content="문화재"><meta name="creator" content="김작성">`,
    );
    expect(item).toMatchObject({ title: '신라 금관 연구', containerTitle: '문화재', author: [{ literal: '김작성' }] });
  });

  it('json-ld: ScholarlyArticle의 제목·저자·학술지·발행처', () => {
    const item = run(
      jsonLdExtractor,
      `<script type="application/ld+json">{"@type":"ScholarlyArticle","headline":"가야 철기","author":{"name":"이가야"},"isPartOf":{"name":"가야학보"},"datePublished":"2021"}</script>`,
    );
    expect(item).toMatchObject({
      title: '가야 철기',
      author: [{ literal: '이가야' }],
      containerTitle: '가야학보',
      issued: { year: 2021 },
    });
  });

  it('bibtex: 학위논문 엔트리는 thesis, RIS 블록은 bibtex가 읽지 않는다', () => {
    const thesis = run(
      bibtexExtractor,
      '',
      '<pre>@phdthesis{a, author={박사람}, title={고려 청자 연구}, school={서울대학교}, year={2020}}</pre>',
    );
    expect(thesis).toMatchObject({ type: 'thesis', title: '고려 청자 연구', publisher: '서울대학교' });
    expect(run(bibtexExtractor, '', '<pre>TY  - JOUR\nTI  - RIS 제목\nER  - </pre>')).toBeNull();
  });

  it('ris: RIS 블록만 읽는다', () => {
    const item = run(risExtractor, '', '<pre>TY  - JOUR\nTI  - 조선 백자 연구\nAU  - 최도공\nPY  - 2019\nER  - </pre>');
    expect(item).toMatchObject({ title: '조선 백자 연구', author: [{ literal: '최도공' }], issued: { year: 2019 } });
    expect(run(risExtractor, '', '<pre>@article{a, title={BibTeX 제목}}</pre>')).toBeNull();
  });

  it('coins: OpenURL 값과 DOI, 학위논문(dissertation)은 thesis', () => {
    const title = encodeURIComponent('통일신라 기와 연구');
    const body = `<span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft_val_fmt=info%3Aofi%2Ffmt%3Akev%3Amtx%3Adissertation&amp;rft.title=${title}&amp;rft.aulast=${encodeURIComponent('정')}&amp;rft.aufirst=${encodeURIComponent('기와')}&amp;rft.inst=${encodeURIComponent('경북대학교')}&amp;rft.date=2018"></span>`;
    expect(run(coinsExtractor, '', body)).toMatchObject({
      type: 'thesis',
      title: '통일신라 기와 연구',
      author: [{ literal: '정기와' }],
      issued: { year: 2018 },
    });
    expect(coinsExtractor.extract(input('', '<span class="Z3988"></span>'))).toBeNull();
  });

  it('extractStandard: 같은 칸이면 인용 내보내기 > citation_* > JSON-LD > DC > OG', () => {
    const result = extractStandard(
      input(
        `<meta name="citation_title" content="메타 제목"><meta property="og:title" content="OG 제목">
         <script type="application/ld+json">{"@type":"ScholarlyArticle","headline":"구조화 제목","author":"가"}</script>`,
        '<pre>@article{a, title={내보내기 제목}, author={나}}</pre>',
      ),
    );
    expect(result.item.title).toBe('내보내기 제목');
    expect(result.sourced.title?.source).toBe('bibtex');
  });

  it('4.3: COinS는 페이지에 하나만 있을 때만 읽는다(참고문헌 목록·검색 결과는 여러 개)', () => {
    const span = (title: string) =>
      `<span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft.atitle=${encodeURIComponent(title)}&amp;rft.au=%ED%99%8D&amp;rft.date=2020"></span>`;
    expect(run(coinsExtractor, '', span('가야 토기'))).toMatchObject({ title: '가야 토기' });
    expect(run(coinsExtractor, '', span('가야 토기') + span('신라 왕릉'))).toBeNull();
  });

  it('4.3: Dublin Core는 이름의 대소문자를 가리지 않고 DCTERMS도 읽는다', () => {
    const item = run(
      dublinCoreExtractor,
      `<meta name="dcterms.title" content="백제 기와"><meta name="DCTERMS.creator" content="박백제">
       <meta name="dc.Date" content="2021-03-01"><meta name="DC.PUBLISHER" content="백제학회">`,
    );
    expect(item).toMatchObject({ title: '백제 기와', author: [{ literal: '박백제' }], issued: { year: 2021 } });
    expect(item?.publisher).toBe('백제학회');
  });
});

describe('논문 페이지 판정 isScholarlyPage (4.3)', () => {
  const doc = (head: string, body = '') => input(head, body).document;
  it('citation_*: 제목 + 저자 + 학술지·DOI·연도 중 하나', () => {
    const base = `<meta name="citation_title" content="고구려 산성의 축조 기법"><meta name="citation_author" content="홍길동">`;
    expect(isScholarlyPage(doc(base))).toBe(false);
    expect(isScholarlyPage(doc(base + `<meta name="citation_publication_date" content="2024">`))).toBe(true);
  });
  it('citation_* 이름의 대소문자를 가리지 않는다(legacy는 Chrome에서 [name=… i]로 봤다)', () => {
    const head = `<meta name="Citation_Title" content="고구려 산성의 축조 기법"><meta name="CITATION_AUTHOR" content="홍길동">
      <meta name="citation_Journal_Title" content="고구려발해연구"><meta name="Citation_DOI" content="10.1234/abc">`;
    expect(isScholarlyPage(doc(head))).toBe(true);
    expect(run(highwireExtractor, head)).toMatchObject({
      title: '고구려 산성의 축조 기법',
      author: [{ literal: '홍길동' }],
      containerTitle: '고구려발해연구',
      DOI: '10.1234/abc',
    });
  });
  it('Dublin Core·DCTERMS(대소문자 무관)도 본다. 출처를 섞어도 된다', () => {
    expect(
      isScholarlyPage(
        doc(
          `<meta name="DCTERMS.title" content="백제 기와의 변천"><meta name="citation_author" content="박백제"><meta name="dcterms.issued" content="2021">`,
        ),
      ),
    ).toBe(true);
  });
  it('JSON-LD ScholarlyArticle은 제목·저자만으로 참', () => {
    const ld = (type: string) =>
      `<script type="application/ld+json">{"@graph":[{"@type":"${type}","headline":"신라 왕릉의 구조","author":{"name":"이신라"}}]}</script>`;
    expect(isScholarlyPage(doc(ld('ScholarlyArticle')))).toBe(true);
    expect(isScholarlyPage(doc(ld('BlogPosting')))).toBe(false);
  });
  it('Open Graph·일반 SEO 태그·COinS만으로는 거짓', () => {
    expect(
      isScholarlyPage(
        doc(
          `<meta property="og:title" content="주말 경주 답사 후기"><meta name="author" content="블로거"><meta name="date" content="2024-05-01">`,
          `<span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft.atitle=%EA%B0%80%EC%95%BC&amp;rft.au=%ED%99%8D&amp;rft.jtitle=x&amp;rft.date=2020"></span>`,
        ),
      ),
    ).toBe(false);
  });
});

it('접근 가능한 논문 프레임이 하나일 때만 그 문서를 고른다', () => {
  const root = input('').document;
  const article = input(
    '<meta name="citation_title" content="Pottery at the coast"><meta name="citation_author" content="Alex Smith"><meta name="citation_journal_title" content="Antiquity">',
  ).document;
  const frames = [null, input('<title>News</title>').document, article].map((child) => {
    const frame = root.createElement('iframe');
    Object.defineProperty(frame, 'contentDocument', { value: child });
    return frame;
  });
  const query = root.querySelectorAll.bind(root);
  Object.defineProperty(root, 'querySelectorAll', {
    value: (selector: string) => (selector === 'iframe' ? frames : query(selector)),
  });
  expect(singleScholarlyFrame(root)).toBe(article);
  frames.push(frames[2]!);
  expect(singleScholarlyFrame(root)).toBeNull();
});

it('기관을 알 수 없는 학위명만으로 발행기관을 만들지 않는다', () => {
  expect(sourcedFromFields({ thesisDegree: '석사' }, 'bibtex')?.publisher).toBeUndefined();
});
