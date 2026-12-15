import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PresetSelect, useStatus } from './parts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('기본 양식 목록도 비어 있으면 선택값을 빈 값으로 표시한다', () => {
  const onChange = vi.fn();
  render(<PresetSelect label="양식" value="missing" builtin={[]} user={[]} onChange={onChange} />);
  expect((screen.getByLabelText('양식') as HTMLSelectElement).value).toBe('');
  expect(onChange).not.toHaveBeenCalled();
});

it('새 알림은 이전 만료 시간을 취소하고 마지막 알림부터 2초 뒤 사라진다', () => {
  vi.useFakeTimers();
  const { result, unmount } = renderHook(() => useStatus());
  const view = render(result.current[0]);
  act(() => result.current[1]('첫 알림'));
  view.rerender(result.current[0]);
  expect(screen.getByRole('status').textContent).toBe('첫 알림');
  act(() => vi.advanceTimersByTime(1500));
  act(() => result.current[1]('새 알림'));
  view.rerender(result.current[0]);
  act(() => vi.advanceTimersByTime(500));
  view.rerender(result.current[0]);
  expect(screen.getByRole('status').textContent).toBe('새 알림');
  act(() => vi.advanceTimersByTime(1500));
  view.rerender(result.current[0]);
  expect(screen.getByRole('status').textContent).toBe('');
  unmount();
});
