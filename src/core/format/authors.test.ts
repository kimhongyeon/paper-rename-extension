import { describe, expect, it } from 'vitest';
import { formatAuthors, nameText } from './authors';

describe('저자 이름 표시', () => {
  it('성만 표시할 때 성이 없으면 이름을 사용하고 둘 다 없으면 비운다', () => {
    expect(nameText({ family: 'Smith', given: 'Jane' }, 'family')).toBe('Smith');
    expect(nameText({ given: 'Jane' }, 'family')).toBe('Jane');
    expect(nameText({}, 'family')).toBe('');
    expect(nameText({ literal: '  김민수  ' }, 'family')).toBe('김민수');
  });

  it('빈 저자를 제외하고 성만 연결한다', () => {
    expect(
      formatAuthors([{ family: 'Smith', given: 'Jane' }, {}, { given: 'Alex' }], {
        authorForm: 'family',
        joiner: ', ',
      }),
    ).toBe('Smith, Alex');
  });
});
