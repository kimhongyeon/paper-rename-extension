import assert from 'node:assert/strict';
import { it } from 'vitest';
import { parseBibtex, parseRis } from '../extract/standard/citation-export';
import { renderPaperBibtex, renderPaperRis } from './paper-export';

it('renderBibtex and renderRis round-trip through the parsers', () => {
  const meta = {
    authors: ['김영희', '박철수'],
    titleMain: '근대 문학의 매체성과 독자',
    titleSub: '잡지 문화를 중심으로',
    journalName: '한국문학연구',
    publisher: '한국문학회',
    volume: '42',
    issue: '3',
    pageFirst: '15',
    pageLast: '42',
    year: '2025',
    doi: '10.1234/abcd',
  };

  const fromBibtex = parseBibtex(renderPaperBibtex(meta));
  assert.deepEqual(fromBibtex.authors, meta.authors);
  assert.equal(fromBibtex.titleMain, meta.titleMain);
  assert.equal(fromBibtex.titleSub, meta.titleSub);
  assert.equal(fromBibtex.journalName, meta.journalName);
  assert.equal(fromBibtex.volume, meta.volume);
  assert.equal(fromBibtex.issue, meta.issue);
  assert.equal(fromBibtex.pageFirst, meta.pageFirst);
  assert.equal(fromBibtex.pageLast, meta.pageLast);
  assert.equal(fromBibtex.year, meta.year);
  assert.equal(fromBibtex.doi, meta.doi);

  const fromRis = parseRis(renderPaperRis(meta));
  assert.deepEqual(fromRis.authors, meta.authors);
  assert.equal(fromRis.titleMain, meta.titleMain);
  assert.equal(fromRis.journalName, meta.journalName);
  assert.equal(fromRis.pageLast, meta.pageLast);
  assert.equal(fromRis.year, meta.year);
});

it('bibtex citation keys stay distinct for Korean authors', () => {
  const keyOf = (meta: object) => renderPaperBibtex(meta).split('\n')[0] ?? '';
  const first = keyOf({ authors: ['김영희'], titleMain: '근대 문학의 매체성', year: '2025' });
  const second = keyOf({ authors: ['박철수'], titleMain: '조선 후기 회화', year: '2025' });

  assert.notEqual(first, second, '한글 저자끼리 키가 충돌하면 .bib 라이브러리가 망가진다');
  assert.ok(first.includes('김영희2025'));
  assert.ok(keyOf({ authors: ['Jane Smith'], titleMain: 'Deep Learning', year: '2024' }).includes('janesmith2024'));
});

it('thesis metadata exports as a thesis entry', () => {
  const thesis = {
    authors: ['홍길동'],
    titleMain: '학위논문 제목',
    thesisInstitution: '서울시립대학교',
    thesisDegree: '석사',
    year: '2026',
  };
  const bib = renderPaperBibtex(thesis);
  assert.ok(bib.startsWith('@mastersthesis{'));
  assert.ok(bib.includes('school = {서울시립대학교}'));
  assert.ok(!bib.includes('journal ='));

  assert.ok(renderPaperRis(thesis).includes('TY  - THES'));
  assert.ok(renderPaperBibtex(Object.assign({}, thesis, { thesisDegree: '박사' })).startsWith('@phdthesis{'));
});

// ── 0.2.0: 접근 경로와 무관한 매칭 ──
