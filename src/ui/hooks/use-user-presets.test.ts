import { renderHook, act } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { useUserPresets } from './use-user-presets';
import { listUserPresets } from '../../core/storage/user-presets';
vi.mock('../../core/storage/user-presets', () => ({ listUserPresets: vi.fn() }));
it('늦은 초기 응답과 재조회 실패가 최신 양식을 덮지 않는다', async () => {
  const old = Promise.withResolvers<Awaited<ReturnType<typeof listUserPresets>>>();
  const latest = [{ id: 'user:1', name: '새 양식', locale: 'ko' as const, byType: { default: [] } }];
  vi.mocked(listUserPresets)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(latest)
    .mockRejectedValueOnce(new Error());
  const view = renderHook(useUserPresets);
  await act(() => view.result.current.reload());
  await act(async () => old.resolve([]));
  await act(() => view.result.current.reload());
  expect(view.result.current.userPresets).toEqual(latest);
  view.unmount();
});
