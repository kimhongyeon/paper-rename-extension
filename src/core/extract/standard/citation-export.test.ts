import assert from 'node:assert/strict';
import { it } from 'vitest';
import { parseBibtex, parseCitationExport, parseRis } from './citation-export';

it('parseBibtex reads a Korean journal entry', () => {
  const bib = [
    '@article{kci2025,',
    '  author = {김영희 and 박철수},',
    '  title = {{근대 문학의 매체성과 독자: 잡지 문화를 중심으로}},',
    '  journal = {한국문학연구},',
    '  publisher = {한국문학회},',
    '  volume = {42},',
    '  number = {3},',
    '  pages = {15--42},',
    '  year = {2025},',
    '  doi = {10.1234/abcd.2025}',
    '}',
  ].join('\n');
  const meta = parseBibtex(bib);

  assert.deepEqual(meta.authors, ['김영희', '박철수']);
  assert.equal(meta.titleMain, '근대 문학의 매체성과 독자');
  assert.equal(meta.titleSub, '잡지 문화를 중심으로');
  assert.equal(meta.journalName, '한국문학연구');
  assert.equal(meta.publisher, '한국문학회');
  assert.equal(meta.volume, '42');
  assert.equal(meta.issue, '3');
  assert.equal(meta.pageFirst, '15');
  assert.equal(meta.pageLast, '42');
  assert.equal(meta.year, '2025');
  assert.equal(meta.doi, '10.1234/abcd.2025');
});

it('parseBibtex handles nested braces, quotes and thesis entries', () => {
  const nested = '@article{x, title = {제목 {안쪽} 중괄호}, year = "2024", volume = 7}';
  const meta = parseBibtex(nested);
  assert.equal(meta.titleMain, '제목 안쪽 중괄호');
  assert.equal(meta.year, '2024');
  assert.equal(meta.volume, '7');

  const thesis = '@phdthesis{y, author = {홍길동}, title = {학위논문}, school = {서울시립대학교}, year = {2026}}';
  const thesisMeta = parseBibtex(thesis);
  assert.equal(thesisMeta.thesisInstitution, '서울시립대학교');
  assert.equal(thesisMeta.thesisDegree, '박사');
  assert.equal(thesisMeta.publisher, '서울시립대학교');
});

it('parseBibtex flips western name order but leaves Korean names alone', () => {
  const western = parseBibtex('@article{x, author = {Smith, Jane and Doe, John}}');
  assert.deepEqual(western.authors, ['Jane Smith', 'John Doe']);

  const korean = parseBibtex('@article{x, author = {김영희 and 박철수}}');
  assert.deepEqual(korean.authors, ['김영희', '박철수']);
});

it('parseRis reads a journal record', () => {
  const ris = [
    'TY  - JOUR',
    'AU  - 김영희',
    'AU  - 박철수',
    'TI  - 근대 문학의 매체성과 독자',
    'T2  - 한국문학연구',
    'PB  - 한국문학회',
    'VL  - 42',
    'IS  - 3',
    'SP  - 15',
    'EP  - 42',
    'PY  - 2025',
    'DO  - https://doi.org/10.1234/abcd',
    'ER  - ',
  ].join('\n');
  const meta = parseRis(ris);

  assert.deepEqual(meta.authors, ['김영희', '박철수']);
  assert.equal(meta.titleMain, '근대 문학의 매체성과 독자');
  assert.equal(meta.journalName, '한국문학연구');
  assert.equal(meta.volume, '42');
  assert.equal(meta.pageLast, '42');
  assert.equal(meta.year, '2025');
  assert.equal(meta.doi, '10.1234/abcd');
});

it('parseCitationExport ignores text that is neither BibTeX nor RIS', () => {
  assert.deepEqual(parseCitationExport('그냥 본문입니다'), {});
  assert.deepEqual(parseCitationExport(''), {});
  assert.ok(parseCitationExport('@article{x, year = {2020}}').year === '2020');
});
