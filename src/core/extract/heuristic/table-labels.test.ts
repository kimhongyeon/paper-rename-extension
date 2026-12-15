import assert from 'node:assert/strict';
import { it } from 'vitest';
import { applyFactsToMetadata } from './table-labels';
import { blankMetadata } from '../paper-metadata';

it('applyFactsToMetadata falls back to publisher institution if thesisInfo lack university', () => {
  const facts = {
    학위논문사항: '학위논문(석사), 2025',
    발행기관: '서울시립대학교 일반대학원',
  };
  const parsed = applyFactsToMetadata(blankMetadata(), facts);
  assert.equal(parsed.thesisInstitution, '서울시립대학교');
  assert.equal(parsed.thesisDegree, '석사학위논문');
  assert.equal(parsed.publisher, '서울시립대학교 석사학위논문');
});
