import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { testHostsIn } from '../e2e/build.ts';

const raw = readFileSync('.output/chrome-mv3-unpacked/manifest.json', 'utf8');
const { key } = JSON.parse(raw);
assert.ok(key, '개발용 공개키가 없습니다.');
const id = createHash('sha256')
  .update(Buffer.from(key, 'base64'))
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
assert.equal(id, 'dbdandkdmdpjinnhankhhonnnkmpkmlg', '개발용 확장 ID가 바뀌었습니다.');
assert.deepEqual(testHostsIn(raw), []);
console.log('개발용 확장 ID', id);
