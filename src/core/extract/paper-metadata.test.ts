import assert from 'node:assert/strict';
import { it } from 'vitest';
import { normalizeMetadata } from './paper-metadata';

it('normalizeMetadata cleans journal english full names and parenthesized english titles', () => {
  const meta = {
    journalName: '한국측량학회지 = Journal of the Korean Society of Surveying, Geodesy, Photogrammetry and Cartography',
  };
  const parsed = normalizeMetadata(meta);
  assert.equal(parsed.journalName, '한국측량학회지');
});
