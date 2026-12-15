import { expect, it, vi } from 'vitest';
import { scanFolder } from './scan';
import { createFakeFs } from '../../../tests/helpers/fake-fs';
it('시작 전 취소된 스캔은 폴더 목록도 읽지 않는다', async () => {
  const { root } = createFakeFs();
  const entries = vi.spyOn(root, 'entries');
  const result = await scanFolder(root, { signal: AbortSignal.abort() });
  expect(entries).not.toHaveBeenCalled();
  expect(result.files).toEqual([]);
});
