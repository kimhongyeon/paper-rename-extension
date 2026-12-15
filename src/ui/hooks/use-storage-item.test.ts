import { renderHook, act } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { useStorageItem } from './use-storage-item';
import { settingsItem, DEFAULT_SETTINGS } from '../../core/config/settings';
it('항목 구독을 해제한 뒤 도착한 이전 조회와 알림을 무시한다', async () => {
  const pending = Promise.withResolvers<typeof DEFAULT_SETTINGS>();
  const stop = vi.fn();
  const watch = vi.spyOn(settingsItem, 'watch').mockReturnValue(stop);
  const get = vi.spyOn(settingsItem, 'getValue').mockReturnValue(pending.promise);
  try {
    const view = renderHook(() => useStorageItem(settingsItem));
    view.unmount();
    expect(stop).toHaveBeenCalledOnce();
    await act(async () => {
      pending.resolve(DEFAULT_SETTINGS);
      const notify = watch.mock.calls[0]![0];
      notify(DEFAULT_SETTINGS, DEFAULT_SETTINGS);
    });
    expect(view.result.current.ready).toBe(false);
  } finally {
    get.mockRestore();
    watch.mockRestore();
  }
});
