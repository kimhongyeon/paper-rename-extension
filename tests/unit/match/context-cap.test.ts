import { describe, expect, it } from 'vitest';
import { capContexts } from '../../../src/core/match/context-cap';

const entries = (tabId: number, count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => ({ tabId, n: from + index }));

describe('capContexts (B10)', () => {
  it('한 탭이 많이 보내도 다른 탭의 정보는 남는다', () => {
    const list = [...entries(1, 2), ...entries(2, 40)];
    const kept = capContexts(list, 30, 200);
    expect(kept.filter((entry) => entry.tabId === 1)).toHaveLength(2);
    expect(kept.filter((entry) => entry.tabId === 2).map((entry) => entry.n)).toEqual(
      Array.from({ length: 30 }, (_, index) => index + 10),
    );
  });
  it('전체 상한은 최근 것부터 채우고 순서를 지킨다', () => {
    const list = [...entries(1, 3), ...entries(2, 3), ...entries(3, 3)];
    expect(capContexts(list, 30, 4).map((entry) => `${entry.tabId}:${entry.n}`)).toEqual(['2:2', '3:0', '3:1', '3:2']);
  });
});
