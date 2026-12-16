import { describe, expect, it, vi } from 'vitest';
import {
  createTabGraph,
  graphForStorage,
  lineageLink,
  mergeStoredGraph,
  pruneTabGraph,
  recordHiddenTop,
  recordTabParent,
  recordTabTop,
  relatedToContext,
  removeTab,
  TAB_GRAPH_GRACE_MS,
  TAB_GRAPH_TTL_MS,
} from './tab-graph';

describe('논문 탭 관계 기록', () => {
  it('대학 PDF가 열린 뒤 다른 PDF로 이동해도 최초 원문을 보존한다', () => {
    const graph = createTabGraph();
    const first = 'https://dcollection.korea.ac.kr/public_resource/pdf/123_456.pdf';
    const other = 'https://dcollection.korea.ac.kr/public_resource/pdf/789_456.pdf';
    recordTabTop(graph, 1, 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=abc', 100);
    recordTabTop(graph, 1, first, 200);
    recordTabTop(graph, 1, other, 300);
    expect(graph.tops['1']).toMatchObject({ url: other, firstCampusPdfUrl: first });
    recordHiddenTop(graph, 1, 400);
    expect(graph.tops['1']?.firstCampusPdfUrl).toBe(first);
  });

  it('부모 관계를 최대 네 단계까지만 추적하고 순환을 거부한다', () => {
    const graph = createTabGraph();
    expect(recordTabParent(graph, -1, 1, 1)).toBe(false);
    expect(recordTabParent(graph, 1, 1, 1)).toBe(false);
    expect(recordTabParent(graph, 2, 1, 100)).toBe(true);
    expect(recordTabParent(graph, 2, 1, 200)).toBe(false);
    expect(recordTabParent(graph, 1, 2, 300)).toBe(false);
    recordTabParent(graph, 3, 2, 200);
    recordTabParent(graph, 4, 3, 300);
    recordTabParent(graph, 5, 4, 400);
    recordTabParent(graph, 6, 5, 500);
    expect(lineageLink(graph, 5, 1)).toEqual({ depth: 4, at: 100 });
    expect(lineageLink(graph, 6, 1)).toBeNull();
    expect(relatedToContext(5, new Set([1]), graph.parents)).toBe(true);
    expect(relatedToContext(6, new Set([1]), graph.parents)).toBe(false);
  });

  it('숨겨진 탭의 진입 시각과 처음 보인 출처를 보존한다', () => {
    const graph = createTabGraph();
    expect(recordTabTop(graph, -1, 'https://example.org', 1)).toBe(false);
    expect(recordTabTop(graph, 1, 'chrome://settings', 1)).toBe(false);
    expect(recordTabTop(graph, 1, 'https://example.org/paper', 100)).toBe(true);
    recordHiddenTop(graph, 1, 200);
    recordHiddenTop(graph, 1, 300);
    expect(graph.tops['1']).toEqual({
      url: '',
      hidden: true,
      at: 200,
      firstSite: 'example.org',
      firstUrl: 'https://example.org/paper',
    });
    recordHiddenTop(graph, 2, 400);
    expect(graph.tops['2']).toEqual({ url: '', hidden: true, at: 400, firstSite: '', firstUrl: '' });
  });

  it('기록을 합칠 때 현재 메모리가 우선하고 탭을 닫아도 자식 여부를 알려 준다', () => {
    const graph = createTabGraph();
    recordTabParent(graph, 2, 1, 100);
    recordTabTop(graph, 1, 'https://example.org/new', 200);
    mergeStoredGraph(graph, { parents: { '2': { parent: 7, at: 50 }, '3': { parent: 2, at: 60 } }, tops: {} });
    expect(graph.parents['2']).toEqual({ parent: 1, at: 100 });
    expect(graphForStorage(graph).parents['3']?.parent).toBe(2);
    expect(removeTab(graph, 1)).toBe(true);
    expect(graph.tops['1']).toBeUndefined();
    expect(removeTab(graph, 3)).toBe(false);
  });

  it('유예 시간이 지난 무관한 탭과 만료된 관련 탭은 정리한다', () => {
    const graph = createTabGraph();
    const now = TAB_GRAPH_TTL_MS + 500_000;
    recordTabParent(graph, 2, 1, now - TAB_GRAPH_GRACE_MS - 1);
    recordTabParent(graph, 3, 1, now - TAB_GRAPH_TTL_MS);
    recordTabTop(graph, 4, 'https://example.org/', now - TAB_GRAPH_GRACE_MS - 1);
    pruneTabGraph(graph, now, new Set([1]));
    expect(graph.parents['2']).toBeDefined();
    expect(graph.parents['3']).toBeUndefined();
    expect(graph.tops['4']).toBeUndefined();
  });

  it('시각이 빠진 기록은 현재 시각을 사용한다', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(5000);
      const graph = createTabGraph();
      recordTabParent(graph, 2, 1, undefined);
      recordTabTop(graph, 1, 'https://example.org/', undefined);
      expect(graph.parents['2']?.at).toBe(5000);
      expect(graph.tops['1']?.at).toBe(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('중복 주소는 기록하지 않고 주소가 바뀌어도 최초 출처를 유지한다', () => {
    const graph = createTabGraph();
    expect(lineageLink(graph, 1, 1)).toBeNull();
    expect(lineageLink(graph, -1, 1)).toBeNull();
    expect(recordTabTop(graph, 1, undefined, 1)).toBe(false);
    recordTabTop(graph, 1, 'https://example.org/paper', 100);
    expect(recordTabTop(graph, 1, 'https://example.org/paper#section', 200)).toBe(false);
    expect(recordTabTop(graph, 1, 'https://elsewhere.example/view', 300)).toBe(true);
    expect(graph.tops['1']).toMatchObject({ firstSite: 'example.org', firstUrl: 'https://example.org/paper', at: 300 });
    mergeStoredGraph(graph, {});
    expect(graph.tops['1']?.at).toBe(300);
  });

  it('최근 기록만 최대 200건 남긴다', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(100_000);
      const graph = createTabGraph();
      for (let i = 1; i <= 201; i++) recordTabParent(graph, i + 1, 1, i);
      pruneTabGraph(graph, 0, new Set());
      expect(Object.keys(graph.parents)).toHaveLength(200);
      expect(graph.parents['2']).toBeUndefined();
      expect(graph.parents['202']).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
