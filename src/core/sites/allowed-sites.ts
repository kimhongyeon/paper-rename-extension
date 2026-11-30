// 사용자가 허용한 사이트·프록시 목록을 저장소에서 읽어 사이트 판정 모듈에 넣는다.
// 2단계에서는 독립 저장 키 sync:allowedSites에 둔다. 3.7에서 통합 설정으로 옮긴다(PLAN.md S1).
// 저장소 API를 인자로 받는다: 크롬에서는 browser(= chrome), 테스트에서는 콜백식 모의 객체.
import { setAllowedSites } from './site-policy';

export const ALLOWED_SITES_KEY = 'allowedSites';

type Changes = Record<string, { newValue?: unknown } | undefined>;

export interface StorageApi {
  storage?: {
    sync?: { get?: (keys: string, callback?: (items: Record<string, unknown>) => void) => unknown };
    onChanged?: { addListener?: (fn: (changes: Changes, areaName: string) => void) => void };
  };
}

function isThenable(value: unknown): value is PromiseLike<Record<string, unknown>> {
  return Boolean(value) && typeof (value as { then?: unknown }).then === 'function';
}

/** 허용 목록을 한 번 읽는다. 저장소가 없거나 읽기에 실패하면 빈 목록으로 둔다(엄격한 기본값). */
export function loadAllowedSites(api: StorageApi): Promise<void> {
  const get = api.storage?.sync?.get;
  if (typeof get !== 'function') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const apply = (items: Record<string, unknown> | undefined) => {
      if (done) return;
      done = true;
      setAllowedSites(items?.[ALLOWED_SITES_KEY]);
      resolve();
    };
    try {
      // 콜백식(chrome)과 Promise식(browser) 모두 받는다.
      const result = get.call(api.storage!.sync, ALLOWED_SITES_KEY, apply);
      if (isThenable(result)) result.then(apply, () => apply(undefined));
    } catch {
      apply(undefined);
    }
  });
}

/** 허용 목록이 바뀌면(다른 화면이나 다른 기기에서) 사이트 판정 모듈에 바로 반영한다. */
export function watchAllowedSites(api: StorageApi): void {
  const addListener = api.storage?.onChanged?.addListener;
  if (typeof addListener !== 'function') return;
  addListener.call(api.storage!.onChanged, (changes, areaName) => {
    if (areaName === 'sync' && changes && changes[ALLOWED_SITES_KEY])
      setAllowedSites(changes[ALLOWED_SITES_KEY]?.newValue);
  });
}

/** 읽기를 시작하고 변경을 지켜본다. 돌려주는 Promise는 처음 읽기가 끝나면 풀린다. */
export function startAllowedSites(api: StorageApi): Promise<void> {
  watchAllowedSites(api);
  return loadAllowedSites(api);
}

/** 처음 읽기를 최대 ms까지 기다린다. 늦으면 그때의 목록으로 진행한다. */
export function waitForAllowedSites(ready: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    ready.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
