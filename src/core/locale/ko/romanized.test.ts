import { describe, expect, it } from 'vitest';
import { isRomanizedDuplicate } from './romanized';

describe('한글·로마자 중복 저자 판정', () => {
  it.each([
    ['김민수', 'Kim Min Su', true],
    ['김민수', 'Min Su Kim', true],
    ['이차원', 'Lee ChaWon', true],
    ['김철수', 'John Smith', false],
    ['김민수', 'Kim Jin Won', false],
    ['김철수', 'Kim', false],
    ['김', 'Kim Min', false],
    ['김민수', 'Kim 민수', false],
    ['김민수', 'Kim -', false],
    ['김', 'Kim Min Su', false],
    ['123', 'Kim Min Su', false],
    ['', 'Kim Min Su', false],
    ['김민수', '', false],
  ])('%s / %s: %s', (ko, latin, expected) => {
    expect(isRomanizedDuplicate(ko, latin)).toBe(expected);
  });
});
