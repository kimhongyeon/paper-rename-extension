// 템플릿 토큰 목록 편집 (PLAN.md 9.5, 3.11). 옵션 페이지의 프리셋 편집기가 쓰는 순수 함수. 원본을 바꾸지 않고 새 목록을 돌려준다.
// 자리(path)는 숫자 배열이다: [i]는 맨 위 i번째, [i, j]는 i번째 그룹 안의 j번째. 목록 자리(container)는 []가 맨 위, [i]가 i번째 그룹 안.
// 화면은 그룹을 한 겹까지만 만든다(스키마는 더 깊게도 받는다).
import type { Token } from './template';

export type TokenPath = readonly number[];

/** 한 목록에 둘 수 있는 토큰 수(template-schema의 상한과 같다) */
export const MAX_TOKENS_PER_LIST = 40;

function groupTokens(token: Token | undefined): Token[] | null {
  return token && token.kind === 'group' ? token.tokens : null;
}

/** 목록 자리의 토큰들. 자리가 그룹이 아니면 null */
export function listAt(tokens: readonly Token[], container: TokenPath): readonly Token[] | null {
  let current: readonly Token[] = tokens;
  for (const index of container) {
    const inner = groupTokens(current[index]);
    if (!inner) return null;
    current = inner;
  }
  return current;
}

export function tokenAt(tokens: readonly Token[], path: TokenPath): Token | undefined {
  if (!path.length) return undefined;
  const list = listAt(tokens, path.slice(0, -1));
  return list ? list[path[path.length - 1] as number] : undefined;
}

/** 목록 자리의 토큰들을 fn으로 바꾼 새 전체 목록 */
function withList(tokens: readonly Token[], container: TokenPath, fn: (list: Token[]) => Token[]): Token[] {
  if (!container.length) return fn([...tokens]);
  const [head, ...rest] = container as number[];
  return tokens.map((token, index) => {
    if (index !== head || token.kind !== 'group') return token;
    return { ...token, tokens: withList(token.tokens, rest, fn) };
  });
}

/** 넣는다. 자리가 없거나 목록이 가득 찼으면 그대로 돌려준다. 그룹 안에는 그룹을 넣지 않는다. */
export function insertToken(tokens: readonly Token[], container: TokenPath, index: number, token: Token): Token[] {
  const list = listAt(tokens, container);
  if (!list || list.length >= MAX_TOKENS_PER_LIST) return [...tokens];
  if (container.length && token.kind === 'group') return [...tokens];
  const at = Math.max(0, Math.min(index, list.length));
  return withList(tokens, container, (items) => {
    items.splice(at, 0, token);
    return items;
  });
}

export function removeToken(tokens: readonly Token[], path: TokenPath): Token[] {
  if (!tokenAt(tokens, path)) return [...tokens];
  const index = path[path.length - 1] as number;
  return withList(tokens, path.slice(0, -1), (items) => {
    items.splice(index, 1);
    return items;
  });
}

export function replaceToken(tokens: readonly Token[], path: TokenPath, token: Token): Token[] {
  if (!tokenAt(tokens, path)) return [...tokens];
  const index = path[path.length - 1] as number;
  return withList(tokens, path.slice(0, -1), (items) => {
    items[index] = token;
    return items;
  });
}

/**
 * 옮긴다. toIndex는 옮기기 **전** 목록 기준의 끼울 자리다(끌어 놓은 표시 위치). 같은 목록 안에서 뒤로 옮기면 하나 당긴다.
 * 그룹을 그룹 안으로, 가득 찬 다른 목록으로는 옮기지 않는다.
 */
export function moveToken(tokens: readonly Token[], from: TokenPath, toContainer: TokenPath, toIndex: number): Token[] {
  const token = tokenAt(tokens, from);
  const target = listAt(tokens, toContainer);
  if (!token || !target) return [...tokens];
  if (toContainer.length && token.kind === 'group') return [...tokens];
  const fromContainer = from.slice(0, -1);
  const fromIndex = from[from.length - 1] as number;
  const sameList = fromContainer.length === toContainer.length && fromContainer.every((v, i) => v === toContainer[i]);
  if (!sameList && target.length >= MAX_TOKENS_PER_LIST) return [...tokens];
  let index = Math.max(0, Math.min(toIndex, target.length));
  if (sameList) {
    if (index > fromIndex) index -= 1;
    if (index === fromIndex) return [...tokens];
    return withList(tokens, toContainer, (items) => {
      items.splice(fromIndex, 1);
      items.splice(index, 0, token);
      return items;
    });
  }
  // 다른 목록: 맨 위에서 뒤쪽 그룹 안으로 넣으면 지운 뒤 그 그룹의 자리가 하나 당겨진다. 그룹에서 꺼낼 때는 그룹이 남아 그대로다.
  let destination = [...toContainer];
  if (fromContainer.length === 0 && toContainer.length && fromIndex < (toContainer[0] as number)) {
    destination = [(toContainer[0] as number) - 1, ...toContainer.slice(1)];
  }
  const removed = removeToken(tokens, from);
  return insertToken(removed, destination, index, token);
}

/** 한 칸 앞(-1)이나 뒤(+1)로. 키보드로 순서를 바꿀 때 쓴다. */
export function nudgeToken(tokens: readonly Token[], path: TokenPath, delta: -1 | 1): Token[] {
  const index = path[path.length - 1] as number;
  const container = path.slice(0, -1);
  const list = listAt(tokens, container);
  if (!list) return [...tokens];
  const next = index + delta;
  if (next < 0 || next >= list.length) return [...tokens];
  return moveToken(tokens, path, container, delta > 0 ? next + 1 : next);
}

/** 키 순서와 상관없이 같은 토큰 목록인가 */
export function sameTokens(left: readonly Token[] | undefined, right: readonly Token[] | undefined): boolean {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value as object)
              .sort()
              .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
          )
        : value;
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}
