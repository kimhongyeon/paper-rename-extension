import assert from 'node:assert/strict';
import { it } from 'vitest';
import { truncateToByteLength } from './sanitize';

it('truncateToByteLength cuts on code point boundaries', () => {
  // 한글은 UTF-8 3바이트
  assert.equal(truncateToByteLength('가나다라', 9), '가나다');
  assert.equal(truncateToByteLength('가나다라', 11), '가나다');
  assert.equal(truncateToByteLength('가나다라', 12), '가나다라');
  assert.equal(truncateToByteLength('가나다라', 100), '가나다라');
  assert.equal(truncateToByteLength('abc', 2), 'ab');
  assert.equal(truncateToByteLength('가', 0), '');
});

it('truncateToByteLength never splits a surrogate pair', () => {
  // 🙂 는 UTF-8 4바이트 / UTF-16 서로게이트 페어
  assert.equal(truncateToByteLength('a🙂b', 4), 'a');
  assert.equal(truncateToByteLength('a🙂b', 5), 'a🙂');
  // 반쪽 서로게이트가 남지 않아야 한다
  const cut = truncateToByteLength('가🙂나', 6);
  assert.ok(!/[\uD800-\uDFFF]/.test(cut.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')));
});
