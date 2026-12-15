import assert from 'node:assert/strict';
import { it } from 'vitest';
import { parseCrossrefWork } from './crossref';

it('parseCrossrefWork maps a work payload', () => {
  const payload = {
    message: {
      title: ['A Study of Something: A Subtitle'],
      author: [
        { given: 'Jane', family: 'Smith' },
        { given: '길동', family: '홍' },
      ],
      'container-title': ['Journal of Testing'],
      publisher: 'Test Society',
      volume: '12',
      issue: '4',
      page: '100-120',
      issued: { 'date-parts': [[2023, 5, 1]] },
      DOI: '10.1234/xyz',
    },
  };
  const meta = parseCrossrefWork(payload);
  assert.equal(meta.titleMain, 'A Study of Something');
  assert.equal(meta.titleSub, 'A Subtitle');
  assert.deepEqual(meta.authors, ['Jane Smith', '홍길동']);
  assert.equal(meta.journalName, 'Journal of Testing');
  assert.equal(meta.volume, '12');
  assert.equal(meta.pageFirst, '100');
  assert.equal(meta.pageLast, '120');
  assert.equal(meta.year, '2023');
  assert.equal(meta.doi, '10.1234/xyz');

  assert.deepEqual(parseCrossrefWork(null), {});
  assert.deepEqual(parseCrossrefWork({}), {});
});
