import { expect, it } from 'vitest';
import { bodyYear } from './fallback';
it('본문이 없는 문서와 개별 요소에서도 연도를 찾는다', () => {
  const node = document.createElement('section');
  node.textContent = '발행 연도 2024';
  expect(bodyYear(node)).toBe('2024');
  expect(bodyYear({ documentElement: node })).toBe('2024');
});
