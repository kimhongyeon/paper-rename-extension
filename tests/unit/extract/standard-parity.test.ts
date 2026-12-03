// 4.2(PLAN.md 10.1): legacy의 표준 출처 흐름과 새 표준 추출기(파이프라인)를 모든 논문 픽스처에서 견준다.
// legacy 쪽은 extractFromDocument에서 표준 출처만 남긴 순서다: JSON-LD → 메타 태그(citation_* → DC → OG → SEO, 비운 칸만)가 덮어씀
// → 인용 내보내기(BibTeX·RIS)가 덮어씀 → DOI가 없으면 찾기. (표 라벨·사이트 DOM·제목 폴백은 4.3의 추출기라 뺀다.)
// 달라지는 곳은 아래 EXPECTED에 판정과 함께 적는다. 새로 달라지는 곳이 생기면 이 테스트가 실패한다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as metadata from '../../../src/legacy/paper/metadata';
import { parseUniversalMetaTags, type PaperFields } from '../../../src/core/extract/standard/meta-tags';
import { extractStandard } from '../../../src/core/extract/standard/extractors';
import { isScholarlyPage } from '../../../src/core/extract/scholarly';
import { splitAuthors } from '../../../src/core/locale/ko/text';
import { isUsableTitle, normalizeSpaces } from '../../../src/core/extract/text';
import { fromPaperMetadata } from '../../../src/core/model/convert';
import type { BibItem } from '../../../src/core/model/bib-item';

const legacy = metadata as unknown as {
  blankMetadata(source: string, url: string): PaperFields;
  parseJsonLd(doc: Document): PaperFields;
  parseCitationExport(text: string): PaperFields;
  findCitationExportText(doc: Document): string;
  findDoi(doc: Document): string;
};

// legacy mergePreferExtra와 같다(값이 있는 칸은 덮어쓰고, 저자는 목록이 비지 않을 때만).
function mergePreferExtra(base: PaperFields, extra: PaperFields): PaperFields {
  const next: PaperFields = { ...base };
  for (const [key, value] of Object.entries(extra || {})) {
    if (key === 'authors') {
      const authors = Array.isArray(value) ? value : splitAuthors(value);
      if (authors.length) next.authors = authors;
      continue;
    }
    if (value) next[key] = value;
  }
  return next;
}

// legacy hasScholarlyMetadata와 같다(4.14에 legacy를 지우며 여기로 옮겼다, 본문 그대로).
function legacyHasScholarlyMetadata(doc: Document): boolean {
  const content = (selectors: string) => {
    const element = doc.querySelector(selectors);
    return element && normalizeSpaces(element.getAttribute('content') || element.textContent);
  };
  const title = content('meta[name="citation_title" i], meta[name="dc.title" i], meta[name="dcterms.title" i]');
  const author = content('meta[name="citation_author" i], meta[name="dc.creator" i], meta[name="dcterms.creator" i]');
  const identity = content(
    'meta[name="citation_journal_title" i], meta[name="citation_doi" i], meta[name="citation_publication_date" i], meta[name="citation_date" i], meta[name="dc.date" i], meta[name="dcterms.issued" i]',
  );
  if (title && author && identity && isUsableTitle(title)) return true;
  const scholarly = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(scholarly);
    const record = node as Record<string, unknown>;
    const types = ([] as unknown[]).concat(record['@type'] || []);
    if (
      types.some((type) => /(?:^|\/)ScholarlyArticle$/i.test(String(type))) &&
      (record.headline || record.name) &&
      record.author
    )
      return true;
    return Array.isArray(record['@graph']) && record['@graph'].some(scholarly);
  };
  return Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).some((script) => {
    try {
      return scholarly(JSON.parse(script.textContent || ''));
    } catch {
      return false;
    }
  });
}

function legacyStandard(doc: Document): PaperFields {
  let meta = legacy.blankMetadata('fixture', '');
  meta = mergePreferExtra(meta, legacy.parseJsonLd(doc));
  meta = mergePreferExtra(meta, parseUniversalMetaTags(doc));
  meta = mergePreferExtra(meta, legacy.parseCitationExport(legacy.findCitationExportText(doc)));
  if (!meta.doi) meta.doi = legacy.findDoi(doc);
  return meta;
}

const FIELDS = [
  'title',
  'subtitle',
  'author',
  'containerTitle',
  'publisher',
  'issued',
  'volume',
  'issue',
  'page',
  'DOI',
] as const;
function comparable(item: BibItem): Record<string, string> {
  return Object.fromEntries(
    FIELDS.map((field) => {
      const value = item[field];
      if (field === 'author')
        return [
          field,
          (item.author || []).map((n) => n.literal || `${n.given ?? ''} ${n.family ?? ''}`.trim()).join(';'),
        ];
      if (field === 'issued') return [field, String(item.issued?.year ?? '')];
      return [field, String(value ?? '')];
    }),
  );
}

const FIXTURE_DIRS = ['tests/fixtures/paper', 'tests/fixtures/standard', 'e2e/fixtures'];
const files = FIXTURE_DIRS.flatMap((dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.html'))
    .map((name) => path.join(dir, name)),
);

/** 달라지는 필드와 판정 */
const EXPECTED: Record<string, { fields: string[]; verdict: string }> = {
  'tests/fixtures/paper/researchgate.html': {
    fields: ['containerTitle', 'DOI'],
    verdict:
      '4.9: 새 쪽이 맞다. 영어 페이지라 og:site_name("ResearchGate")을 학술지로 읽지 않는다. doi.org 링크의 DOI는 4.3부터 휴리스틱 추출기가 맡아 표준 출처만으로는 없다(파이프라인 전체에서는 찾는다).',
  },
  'tests/fixtures/standard/jsonld-vs-meta.html': {
    fields: ['title', 'author', 'containerTitle'],
    verdict:
      '새 쪽이 맞다. legacy는 메타 태그(DC·OG)가 JSON-LD를 덮어써 og:site_name(사이트 이름)을 학술지로 썼고 DC 제목에 JSON-LD 부제를 붙였다. 10.1 순위(JSON-LD > DC > OG)와 "부제는 제목의 출처를 따른다"로 글 단위 구조화 데이터가 이긴다.',
  },
  'tests/fixtures/standard/coins-only.html': {
    fields: ['title', 'author', 'containerTitle', 'issued', 'volume', 'page', 'DOI'],
    verdict: '새 출처(COinS). legacy는 읽지 못했다.',
  },
  'tests/fixtures/standard/en-journal-article.html': {
    fields: ['title', 'subtitle', 'author', 'containerTitle', 'publisher'],
    verdict:
      '4.4: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). 대등제목 떼기가 "Energy = Mass: …"를 "Energy"로 잘랐고, 저자 칸 "Smith, John"을 쉼표로 나눠 세 명이 여섯 명이 됐고, 한글 없는 괄호 "(JAS)"·"(Amsterdam)"을 지웠다.',
  },
  'tests/fixtures/standard/en-long-title.html': {
    fields: ['author'],
    verdict: '4.4: 새 쪽이 맞다. 저자 칸 "Ionescu, Andrei"를 쉼표로 나누지 않고 한 명("Andrei Ionescu")으로 읽는다.',
  },
  'tests/fixtures/standard/en-og-only.html': {
    fields: ['author', 'containerTitle'],
    verdict:
      '4.4: 새 쪽이 맞다. 영어 페이지에서는 og:site_name(사이트 이름)을 학술지로, meta[name=author](편집부)를 저자로 읽지 않는다.',
  },
  'tests/fixtures/standard/intl-big-publisher.html': {
    fields: ['author'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다("Ferreira, Inês" → "Ferreira"·"Inês").',
  },
  'tests/fixtures/standard/intl-preprint.html': {
    fields: ['author', 'containerTitle', 'DOI'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다. 학술지는 legacy가 og:site_name("arXiv.org", 사이트 이름)을 썼고 새 쪽은 비운다(프리프린트라 학술지가 없다). doi.org 링크의 DOI는 휴리스틱 추출기가 맡아 표준 출처만으로는 없다(파이프라인 전체에서는 찾는다).',
  },
  'tests/fixtures/standard/intl-repository-eprints.html': {
    fields: ['author'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다("Lindqvist, E" → "Lindqvist"·"E").',
  },
  'tests/fixtures/standard/intl-repository-thesis.html': {
    fields: ['author'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다("Alvarez, Daniela M." → "Alvarez"·"Daniela M.").',
  },
};

/**
 * 논문 페이지 판정이 달라지는 픽스처와 판정. 4.3에서 판정을 isScholarlyPage(citation_*·DC 추출기 + JSON-LD ScholarlyArticle)로 바꾸며
 * 4.2에 적었던 두 곳(jsonld-article-only: JSON-LD 경로가 없었다, coins-only: COinS로 참)이 legacy와 같아졌다.
 */
const SCHOLARLY_EXPECTED: Record<string, { legacy: boolean; next: boolean; verdict: string }> = {
  'tests/fixtures/standard/intl-repository-eprints.html': {
    legacy: false,
    next: true,
    verdict:
      '4.11: 새 쪽이 맞고 크롬의 legacy와도 같다. 태그 이름이 대문자(DC.title·DC.creator·DC.date)인데 legacy는 CSS의 i 플래그로 대소문자를 가렸고, 테스트용 DOM(happy-dom)이 그 플래그를 무시해 여기서만 거짓이다(meta-tags.ts의 4.3 주석).',
  },
};

describe('표준 출처: legacy 흐름과 새 파이프라인', () => {
  it.each(files)('%s', (file) => {
    const doc = new DOMParser().parseFromString(fs.readFileSync(file, 'utf8'), 'text/html');
    const before = comparable(fromPaperMetadata(legacyStandard(doc)));
    const result = extractStandard({ document: doc, url: new URL('https://fixture.example/') });
    const after = comparable(result.item);
    const differing = FIELDS.filter((field) => before[field] !== after[field]);
    expect(differing).toEqual(EXPECTED[file]?.fields ?? []);
    const scholarly = {
      legacy: legacyHasScholarlyMetadata(doc),
      next: isScholarlyPage(doc),
    };
    const expectedScholarly = SCHOLARLY_EXPECTED[file];
    if (expectedScholarly)
      expect(scholarly).toEqual({ legacy: expectedScholarly.legacy, next: expectedScholarly.next });
    else expect(scholarly.next).toBe(scholarly.legacy);
  });

  it('달라지는 곳 목록에 없는 픽스처를 적지 않는다', () => {
    for (const file of [...Object.keys(EXPECTED), ...Object.keys(SCHOLARLY_EXPECTED)]) expect(files).toContain(file);
  });
});
