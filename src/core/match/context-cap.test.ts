import { expect, it } from 'vitest';
import { capContexts } from './context-cap';

it('탭 번호가 없는 항목에도 별도 상한을 적용한다', () => {
  expect(capContexts([null, { tabId: 1 }, undefined], 1)).toEqual([{ tabId: 1 }, undefined]);
});
