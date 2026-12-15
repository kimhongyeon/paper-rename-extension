// 4.1(PLAN.md 10.1): 추출 파이프라인 골격. 추출기는 이 테스트 안에서 만든 작은 것들이다(실제 추출기는 4.2·4.3).
import { describe, expect, it } from 'vitest';
import { toSourced, type BibItem, type FieldSource } from '../model/bib-item';
import { runExtractors } from './pipeline';
import { hasScholarlyIdentity } from './scholarly';
import type { ExtractInput, Extractor } from './types';

function input(html: string, url = 'https://journal.example/article/1'): ExtractInput {
  return { document: new DOMParser().parseFromString(html, 'text/html'), url: new URL(url) };
}

/** 메타 태그 하나를 읽는 작은 추출기 */
function metaExtractor(id: FieldSource, name: string, field: keyof BibItem, confidence = 0.9): Extractor {
  return {
    id,
    extract: ({ document }) => {
      const value = document.querySelector(`meta[name="${name}"]`)?.getAttribute('content');
      return value ? toSourced({ type: 'article-journal', [field]: value } as BibItem, id, confidence) : null;
    },
  };
}

function fixed(id: FieldSource, item: Partial<BibItem>, confidence = 0.9): Extractor {
  return { id, extract: () => toSourced({ type: 'unknown', ...item } as BibItem, id, confidence) };
}

const PAGE = `<html><head>
<meta name="citation_title" content="고구려 산성의 축조 기법">
<meta name="og:title" content="고구려 산성의 축조 기법 | 학술지 누리집">
<meta name="dc.title" content="고구려 산성 연구">
</head><body></body></html>`;

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length <= 1) return [list.slice()];
  return list.flatMap((item, index) =>
    permutations([...list.slice(0, index), ...list.slice(index + 1)]).map((rest) => [item, ...rest]),
  );
}

describe('runExtractors', () => {
  it('출처 순위로 합친다(highwire > dublin-core > opengraph)', () => {
    const result = runExtractors(input(PAGE), [
      metaExtractor('opengraph', 'og:title', 'title'),
      metaExtractor('dublin-core', 'dc.title', 'title'),
      metaExtractor('highwire', 'citation_title', 'title'),
    ]);
    expect(result.item.title).toBe('고구려 산성의 축조 기법');
    expect(result.sourced.title?.source).toBe('highwire');
  });

  it('추출기 목록의 순서를 바꿔도 결과가 같다(같은 순위·확신도의 bibtex·ris까지)', () => {
    const extractors = [
      fixed('bibtex', { title: 'BibTeX 제목', volume: '3' }),
      fixed('ris', { title: 'RIS 제목', issue: '2' }),
      fixed('opengraph', { title: 'OG 제목', containerTitle: 'OG 학술지' }),
      fixed('crossref', { containerTitle: 'Crossref Journal', DOI: '10.1/x' }),
      fixed('table-label', { containerTitle: '표 학술지', publisher: '학회' }),
    ];
    const expected = runExtractors(input(PAGE), extractors).sourced;
    expect(expected.title?.source).toBe('bibtex');
    expect(expected.containerTitle?.value).toBe('표 학술지');
    expect(expected.DOI?.source).toBe('crossref');
    for (const order of permutations(extractors)) {
      expect(runExtractors(input(PAGE), order).sourced).toEqual(expected);
    }
  });

  it('같은 출처의 추출기를 둘 두면 받지 않는다(동점이 목록 순서에 기대게 된다)', () => {
    expect(() =>
      runExtractors(input(PAGE), [fixed('heuristic', { title: 'a' }), fixed('heuristic', { title: 'b' })]),
    ).toThrow(/heuristic/);
  });

  it('유형을 모르는 높은 순위 추출기가 낮은 순위의 학위논문 판정을 지우지 않는다', () => {
    const result = runExtractors(input(PAGE), [
      fixed('bibtex', { title: 'BibTeX 제목' }),
      { id: 'highwire', extract: () => toSourced({ type: 'thesis', genre: '석사학위논문' }, 'highwire', 0.9) },
    ]);
    expect(result.item.type).toBe('thesis');
    expect(result.item.title).toBe('BibTeX 제목');
  });

  it('같은 순위면 확신도가 높은 값', () => {
    const result = runExtractors(input(PAGE), [
      fixed('ris', { title: '확신 낮음' }, 0.3),
      fixed('bibtex', { title: '확신 높음' }, 0.8),
    ]);
    expect(result.item.title).toBe('확신 높음');
  });

  it('추출기 하나가 실패해도 나머지는 돌고, 실패는 진단에 남는다', () => {
    const broken: Extractor = {
      id: 'json-ld',
      extract: () => {
        throw new Error('잘못된 JSON');
      },
    };
    const result = runExtractors(input(PAGE), [broken, metaExtractor('highwire', 'citation_title', 'title')]);
    expect(result.item.title).toBe('고구려 산성의 축조 기법');
    expect(result.runs).toEqual([
      { id: 'json-ld', fields: [], error: '잘못된 JSON' },
      { id: 'highwire', fields: ['type', 'title'] },
    ]);
  });

  it('읽을 것이 없는 추출기(null)는 건너뛰고, 아무것도 없으면 type만 unknown', () => {
    const result = runExtractors(input('<html></html>'), [metaExtractor('highwire', 'citation_title', 'title')]);
    expect(result.item).toEqual({ type: 'unknown' });
    expect(result.runs).toEqual([{ id: 'highwire', fields: [] }]);
  });
});

describe('hasScholarlyIdentity', () => {
  const base: BibItem = { type: 'article-journal', title: '고구려 산성의 축조 기법', author: [{ literal: '홍길동' }] };

  it('제목 + 저자 + 식별 정보(학술지·DOI·연도 중 하나)', () => {
    expect(hasScholarlyIdentity({ ...base, containerTitle: '고구려발해연구' })).toBe(true);
    expect(hasScholarlyIdentity({ ...base, DOI: '10.1/x' })).toBe(true);
    expect(hasScholarlyIdentity({ ...base, issued: { year: 2023 } })).toBe(true);
    expect(hasScholarlyIdentity(base)).toBe(false);
    expect(hasScholarlyIdentity({ ...base, author: [], DOI: '10.1/x' })).toBe(false);
    expect(hasScholarlyIdentity({ ...base, title: ' ', DOI: '10.1/x' })).toBe(false);
  });

  it('제목이 쓸 만한지는 부르는 쪽의 규칙을 쓴다', () => {
    expect(hasScholarlyIdentity({ ...base, DOI: '10.1/x' }, (title) => !title.includes('산성'))).toBe(false);
  });
});

describe('콘텐츠 스크립트에서 돌 수 있다', () => {
  it('src/core/extract는 zod·템플릿 엔진·React를 가져오지 않는다', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    // 4.3: 하위 폴더(standard·heuristic·sites)까지, 그리고 파이프라인이 가져오는 core/model도 본다. 4.4: core/locale도 본다.
    const files = [
      path.resolve('src/core/extract'),
      path.resolve('src/core/model'),
      path.resolve('src/core/locale'),
    ].flatMap((dir) =>
      (fs.readdirSync(dir, { recursive: true }) as string[])
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
        .map((name) => path.join(dir, name)),
    );
    // 4.5: 사이트 어댑터(형식·로더·내장 어댑터·찾기)도 콘텐츠 스크립트에서 돈다.
    const sitesDir = path.resolve('src/core/sites');
    files.push(
      ...fs
        .readdirSync(sitesDir)
        // 4.7: 보고서 다운로드 컨트롤 규칙 엔진도.
        .filter((name) => !name.endsWith('.test.ts') && /^adapter.*\.ts$|^report-controls\.ts$/.test(name))
        .map((name) => path.join(sitesDir, name)),
    );
    expect(files.length).toBeGreaterThan(15);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const imports = [...text.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
      // file-name-parts는 주소의 파일 이름 도우미뿐이다(템플릿 엔진을 가져오지 않는다. legacy 보고서 추출도 쓴다).
      for (const spec of imports.filter((name) => !name?.endsWith('/format/file-name-parts'))) {
        expect(spec, `${file}: ${spec}`).not.toMatch(/^zod$|^react|\/format\/|wxt\/utils\/storage/);
      }
    }
  });
});

it('Error 객체가 아닌 예외도 추출 기록에 남긴다', () => {
  const result = runExtractors(input(''), [
    {
      id: 'json-ld',
      extract() {
        throw 'malformed';
      },
    },
  ]);
  expect(result.runs[0]?.error).toBe('malformed');
});
