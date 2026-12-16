import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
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

it('단체 저자를 보존하고 잘못된 저자 항목은 건너뛴다', () => {
  expect(
    parseCrossrefWork(
      {
        message: { title: 'A useful title', author: [null, 'invalid', {}, { name: '  Society  ' }, { given: 'Jane' }] },
      },
      'en',
    ),
  ).toMatchObject({
    titleMain: 'A useful title',
    authors: ['Society', 'Jane'],
  });
});

it.each(['published', 'published-print', 'published-online'])('%s 날짜를 대체 발행 연도로 사용한다', (field) => {
  expect(parseCrossrefWork({ message: { [field]: { 'date-parts': [[2022, 3]] } } })).toEqual({ year: '2022' });
});

it('잘못된 응답과 날짜 구조는 안전하게 빈 값으로 처리한다', () => {
  expect(parseCrossrefWork('not an object')).toEqual({});
  expect(parseCrossrefWork({ message: { issued: { 'date-parts': [2022] }, author: 'unexpected' } })).toEqual({});
});
