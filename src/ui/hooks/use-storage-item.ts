// WXT 저장소 항목을 React 상태로 쓴다 (PLAN.md 9.5, 3.8). 다른 화면·기기에서 바뀌어도 따라간다(watch).
import { useCallback, useEffect, useState } from 'react';
import type { WxtStorageItem } from 'wxt/utils/storage';

export interface StorageItemState<T> {
  value: T;
  /** 처음 읽기를 마쳤는가 */
  ready: boolean;
  setValue: (next: T) => Promise<void>;
}

export function useStorageItem<T>(item: WxtStorageItem<T, Record<string, unknown>>): StorageItemState<T> {
  const [value, setLocal] = useState<T>(item.fallback);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    item.getValue().then((stored) => {
      if (!active) return;
      setLocal(stored);
      setReady(true);
    });
    const unwatch = item.watch((next) => {
      if (active) setLocal(next);
    });
    return () => {
      active = false;
      unwatch();
    };
  }, [item]);

  const setValue = useCallback(
    async (next: T) => {
      setLocal(next);
      await item.setValue(next);
    },
    [item],
  );

  return { value, ready, setValue };
}
