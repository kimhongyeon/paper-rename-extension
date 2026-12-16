import { it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { settingsItem, DEFAULT_SETTINGS } from '../core/config/settings';
import { useTheme, THEME_CACHE_KEY } from './theme';
it('잘못된 테마는 시스템 설정으로 복구하고 해제 뒤에 도착한 조회는 무시한다', async () => {
  const pending = Promise.withResolvers<typeof DEFAULT_SETTINGS>();
  const get = vi.spyOn(settingsItem, 'getValue').mockReturnValue(pending.promise);
  const watch = vi.spyOn(settingsItem, 'watch').mockReturnValue(vi.fn());
  try {
    const view = renderHook(useTheme);
    act(() => watch.mock.calls[0]![0]({} as typeof DEFAULT_SETTINGS, DEFAULT_SETTINGS));
    expect(localStorage.getItem(THEME_CACHE_KEY)).toBe('system');
    view.unmount();
    await act(async () => pending.resolve({ ...DEFAULT_SETTINGS, theme: 'dark' }));
    expect(localStorage.getItem(THEME_CACHE_KEY)).toBe('system');
  } finally {
    get.mockRestore();
    watch.mockRestore();
    localStorage.removeItem(THEME_CACHE_KEY);
  }
});
