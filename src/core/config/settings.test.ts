import { expect, it, vi } from 'vitest';
import { readSettings, settingsItem, DEFAULT_SETTINGS } from './settings';

it('저장된 설정이 손상되면 기본 설정으로 연다', async () => {
  const get = vi.spyOn(settingsItem, 'getValue').mockResolvedValueOnce({} as typeof DEFAULT_SETTINGS);
  try {
    expect(await readSettings()).toEqual(DEFAULT_SETTINGS);
  } finally {
    get.mockRestore();
  }
});
