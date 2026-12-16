import { expect, it } from 'vitest';
import { isEmptyValue, fromSourced } from './bib-item';

it('중첩된 빈 값과 출처가 없는 항목을 건너뛴다', () => {
  expect(isEmptyValue({ author: [], issued: { year: null, month: undefined } })).toBe(true);
  expect(fromSourced({ title: undefined })).toEqual({ type: 'unknown' });
});
