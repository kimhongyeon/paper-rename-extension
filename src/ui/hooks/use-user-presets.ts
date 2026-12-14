import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import type { Template } from '../../core/format/template';
import { listUserPresets } from '../../core/storage/user-presets';

// 동기화 시 목록과 개별 양식이 따로 도착할 수 있다. 연속 변경은 모아서 읽고
// 먼저 시작한 조회가 나중에 끝나더라도 최신 목록을 덮어쓰지 않는다.
export function useUserPresets() {
  const [userPresets, setUserPresets] = useState<Template[]>([]);
  const version = useRef(0);
  const reload = useCallback(async () => {
    const request = ++version.current;
    const presets = await listUserPresets().catch(() => null);
    if (presets && request === version.current) setUserPresets(presets);
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area !== 'sync' || !Object.keys(changes).some((key) => key === 'presetIndex' || key.startsWith('preset:')))
        return;
      clearTimeout(timer);
      timer = setTimeout(reload, 50);
    };
    browser.storage.onChanged.addListener(changed);
    void reload();
    return () => {
      version.current++;
      clearTimeout(timer);
      browser.storage.onChanged.removeListener(changed);
    };
  }, [reload]);
  return { userPresets, reload };
}
