import { expect, it } from 'vitest';
import { errorName } from './fs-handles';

it('예외의 이름은 문자열일 때만 반환한다', () => {
  expect(errorName(new DOMException('missing', 'NotFoundError'))).toBe('NotFoundError');
  for (const value of [null, 'failed', { name: 1 }]) expect(errorName(value)).toBe('');
});
