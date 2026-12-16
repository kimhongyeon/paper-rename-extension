import assert from 'node:assert/strict';
import { it } from 'vitest';
import { findDoi, normalizeDoi } from './doi';

const htmlDoc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
it('normalizeDoi accepts the common shapes and trims trailing punctuation', () => {
  assert.equal(normalizeDoi('https://doi.org/10.1234/abcd'), '10.1234/abcd');
  assert.equal(normalizeDoi('doi:10.1234/abcd.2025'), '10.1234/abcd.2025');
  assert.equal(normalizeDoi('10.1234/abcd,'), '10.1234/abcd');
  assert.equal(normalizeDoi('DOI 없음'), '');
  assert.equal(normalizeDoi(''), '');
});

it('findDoi prefers the citation_doi meta tag', () => {
  const html =
    "<html><head><meta name='citation_doi' content='10.5555/meta.1'></head>" +
    "<body><a href='https://doi.org/10.9999/body.2'>링크</a></body></html>";
  assert.equal(findDoi(htmlDoc(html)), '10.5555/meta.1');

  const onlyLink = "<html><body><a href='https://doi.org/10.9999/body.2'>링크</a></body></html>";
  assert.equal(findDoi(htmlDoc(onlyLink)), '10.9999/body.2');
});

it('문서가 없으면 DOI를 추정하지 않는다', () => {
  assert.equal(findDoi(null as unknown as Document), '');
});
