// 탭 계보(어느 탭이 어느 탭을 열었나)와 탭의 최상위 주소 기록 (PLAN.md 8.1, 2.18).
// src/legacy/paper/background-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// - 2.10b(S8.4): tabs·webNavigation 권한 없이 tabs.onCreated의 openerTabId와 onUpdated만으로 기록한다.
// - 2.12(S11): 논문 정보와 관련 있는 탭의 기록만 남긴다(prune).
// 상태는 graph 객체 하나에 담고 호출하는 쪽(팩토리 인스턴스)이 소유한다. 모듈 수준 상태는 두지 않는다.
import { sameUrl } from '../sites/site-policy';
import { campusPdfId } from '../download/riss-viewer';
import { siteKey } from './paper-match';

export interface TabLink {
  parent: number;
  at: number;
}

export interface TabTop {
  url: string;
  at: number;
  firstSite: string;
  firstUrl: string;
  firstCampusPdfUrl?: string;
  hidden?: boolean;
}

export interface TabGraph {
  parents: Record<string, TabLink>;
  tops: Record<string, TabTop>;
}

export const TAB_GRAPH_TTL_MS = 2 * 60 * 60 * 1000;
export const MAX_TAB_GRAPH_ENTRIES = 200;
// 논문 정보보다 먼저 열린 자식 탭(정보는 페이지가 뜬 뒤 0.5~4초에 온다)을 놓치지 않도록, 관계없는 기록도
// 이 시간 동안은 둔다. 2분은 2.10b 전에 webNavigation 이동 기록을 두던 시간과 같다.
export const TAB_GRAPH_GRACE_MS = 2 * 60 * 1000;
export const MAX_LINEAGE_DEPTH = 4;

export function createTabGraph(): TabGraph {
  return { parents: {}, tops: {} };
}

export function validTabId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

/** tabId 자신이나 그 조상(MAX_LINEAGE_DEPTH까지)이 ids에 있는가 */
export function relatedToContext(tabId: number, ids: Set<number>, parents: Record<string, TabLink>): boolean {
  let current = tabId;
  for (let depth = 0; depth <= MAX_LINEAGE_DEPTH && validTabId(current); depth++) {
    if (ids.has(current)) return true;
    const link = parents[String(current)];
    current = link ? link.parent : -1;
  }
  return false;
}

/**
 * 오래된 기록과 논문 정보와 관계없는 기록을 지운다(2.12).
 * @param contextTabIds 논문 정보가 있는 탭 ID들. 닫힌 부모 탭의 계보는 지워져도 그 논문 정보는 자식이 남아 있는 동안
 *   남으므로, 관련 여부는 계보가 아니라 논문 정보 목록으로 판단한다.
 */
export function pruneTabGraph(graph: TabGraph, now: number, contextTabIds: Set<number>): void {
  const currentTime = Number(now) || Date.now();
  const parents = graph.parents;
  const keep = <T extends { at: number }>(map: Record<string, T>): Record<string, T> =>
    Object.fromEntries(
      Object.entries(map)
        .filter(([tabId, value]) => {
          if (!value || currentTime - value.at >= TAB_GRAPH_TTL_MS) return false;
          return currentTime - value.at < TAB_GRAPH_GRACE_MS || relatedToContext(Number(tabId), contextTabIds, parents);
        })
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, MAX_TAB_GRAPH_ENTRIES),
    );
  graph.parents = keep(graph.parents);
  graph.tops = keep(graph.tops);
}

// childTabId에서 부모 쪽으로 올라가며 ancestorTabId를 찾는다.
// 찾으면 { depth, at }을 돌려준다. at은 ancestor 바로 아래 탭이 열린 시각이다.
export function lineageLink(
  graph: TabGraph,
  childTabId: unknown,
  ancestorTabId: unknown,
): { depth: number; at: number } | null {
  if (!validTabId(childTabId) || !validTabId(ancestorTabId) || childTabId === ancestorTabId) {
    return null;
  }
  let current = childTabId;
  for (let depth = 1; depth <= MAX_LINEAGE_DEPTH; depth++) {
    const link = graph.parents[String(current)];
    if (!link || !validTabId(link.parent)) {
      return null;
    }
    if (link.parent === ancestorTabId) {
      return { depth, at: link.at };
    }
    current = link.parent;
  }
  return null;
}

/** 새 탭이 어느 탭에서 열렸는지 기록한다. 기록이 바뀌었으면 true. */
export function recordTabParent(graph: TabGraph, childTabId: unknown, parentTabId: unknown, at: unknown): boolean {
  if (!validTabId(childTabId) || !validTabId(parentTabId) || childTabId === parentTabId) {
    return false;
  }
  // 순환을 만들지 않는다.
  if (lineageLink(graph, parentTabId, childTabId)) {
    return false;
  }
  // 같은 관계를 다시 알려 와도(탭 정보에 openerTabId가 계속 남아 있다) 처음 열린 시각을 지킨다.
  const existing = graph.parents[String(childTabId)];
  if (existing && existing.parent === parentTabId) {
    return false;
  }
  graph.parents[String(childTabId)] = { parent: parentTabId, at: Number(at) || Date.now() };
  return true;
}

/** 탭의 최상위 주소가 바뀐 것을 기록한다. 기록이 바뀌었으면 true. */
export function recordTabTop(graph: TabGraph, tabId: unknown, url: unknown, at: unknown): boolean {
  if (!validTabId(tabId) || !/^https?:/i.test(String(url || ''))) {
    return false;
  }
  const previous = graph.tops[String(tabId)];
  if (previous && sameUrl(previous.url, url)) {
    return false;
  }
  // 탭이 처음 도착한 사이트를 기억해 둔다. 뷰어가 쪽을 넘기며 주소를 바꾸는 것(같은 사이트)과
  // 사용자가 다른 사이트로 옮겨 간 것(방황)을 구분하는 데 쓴다.
  const firstSite = previous && previous.firstSite ? previous.firstSite : siteKey(url);
  const firstUrl = previous && previous.firstUrl ? previous.firstUrl : String(url);
  const firstCampusPdfUrl = previous?.firstCampusPdfUrl || (campusPdfId(String(url)) ? String(url) : undefined);
  graph.tops[String(tabId)] = {
    url: String(url),
    at: Number(at) || Date.now(),
    firstSite,
    firstUrl,
    ...(firstCampusPdfUrl ? { firstCampusPdfUrl } : {}),
  };
  return true;
}

// 2.10b(PLAN.md S8.4 5번): tabs 권한이 없으면 등록·허용 사이트가 아닌 페이지의 주소가 보이지 않는다.
// 그런 페이지가 탭에 다 뜨면(status complete인데 url이 없다) "허용 범위 밖의 페이지에 있다"고만 기록한다.
// at은 주소가 보이던(또는 기록이 없던) 탭이 처음 숨은 페이지에 들어간 시각이다. 이미 숨은 페이지에 있던 탭은
// at을 바꾸지 않는다: 다운로드 링크를 누를 때의 로딩이나 뷰어 안의 이동을 "한참 뒤에 뜬 페이지"로 보지 않기 위해서다.
// firstSite·firstUrl은 그 전에 보였던 첫 주소를 이어받는다.
export function recordHiddenTop(graph: TabGraph, tabId: number, now: number): void {
  const previous = graph.tops[String(tabId)];
  graph.tops[String(tabId)] = {
    url: '',
    hidden: true,
    at: previous && previous.hidden ? previous.at : now,
    firstSite: previous && previous.firstSite ? previous.firstSite : '',
    firstUrl: previous && previous.firstUrl ? previous.firstUrl : '',
    ...(previous?.firstCampusPdfUrl ? { firstCampusPdfUrl: previous.firstCampusPdfUrl } : {}),
  };
}

/** 닫힌 탭의 기록을 지운다. 그 탭이 연 자식 탭이 아직 남아 있으면 true. */
export function removeTab(graph: TabGraph, tabId: number): boolean {
  delete graph.tops[String(tabId)];
  delete graph.parents[String(tabId)];
  return Object.values(graph.parents).some((link) => link && link.parent === tabId);
}

/** 저장본을 합친다. 메모리에 있는 최신 관계가 저장본보다 우선한다. */
export function mergeStoredGraph(graph: TabGraph, stored: { parents?: unknown; tops?: unknown }): void {
  graph.parents = Object.assign({}, (stored.parents as Record<string, TabLink>) || {}, graph.parents);
  graph.tops = Object.assign({}, (stored.tops as Record<string, TabTop>) || {}, graph.tops);
}

export function graphForStorage(graph: TabGraph): { parents: Record<string, TabLink>; tops: Record<string, TabTop> } {
  return { parents: graph.parents, tops: graph.tops };
}
