// B10(PLAN.md 8절): 수집한 컨텍스트 수 상한. 원래는 전체 30개만 남겨, 다운로드 컨트롤이 많은 페이지 하나가
// 다른 탭(그리고 같은 페이지 앞쪽)의 정보를 밀어냈다. 이제 탭마다 최근 perTab개, 전체로는 최근 total개를 남긴다.

/** 탭 하나에 남기는 컨텍스트 수 */
export const CONTEXTS_PER_TAB = 30;
/** 모든 탭을 합쳐 남기는 컨텍스트 수(storage.session 용량 보호) */
export const CONTEXTS_TOTAL = 200;

type Entry = { tabId?: unknown } | null | undefined;

/** 오래된 것부터 새 것 순서인 목록에서 상한을 넘는 오래된 항목을 뺀다. 순서는 그대로 둔다. */
export function capContexts<T extends Entry>(
  entries: readonly T[],
  perTab: number = CONTEXTS_PER_TAB,
  total: number = CONTEXTS_TOTAL,
): T[] {
  const seen = new Map<unknown, number>();
  const kept: T[] = [];
  for (let index = entries.length - 1; index >= 0 && kept.length < total; index--) {
    const entry = entries[index] as T;
    const key = entry && typeof entry === 'object' ? entry.tabId : undefined;
    const count = seen.get(key) ?? 0;
    if (count >= perTab) continue;
    seen.set(key, count + 1);
    kept.push(entry);
  }
  return kept.reverse();
}
