import { expect, it } from 'vitest';
import { hasScholarlyIdentity } from './scholarly';

it('저자 이름이 분리된 경우 성이나 이름 한쪽만 있어도 인정한다', () => {
  const base = { type: 'article-journal', title: '제목', DOI: '10.1111/doc' } as const;
  for (const name of [{ family: 'Kim' }, { given: 'Min' }])
    expect(hasScholarlyIdentity({ ...base, author: [name] })).toBe(true);
  expect(hasScholarlyIdentity({ ...base, author: [{ given: '' }] })).toBe(false);
});
