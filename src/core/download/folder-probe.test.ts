// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AUTO_INBOX, prepareFolder, probeFolder, probeSuggestion } from './folder-probe';
import type { StoredFolder } from '../library/folder-store';

const downloads = vi.hoisted(() => ({
  download: vi.fn(),
  search: vi.fn(),
  removeFile: vi.fn(),
  erase: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('wxt/browser', async (original) => ({
  browser: { ...(await original<typeof import('wxt/browser')>()).browser, downloads },
}));
let item: { filename: string; url: string; state: string };
function folder(name: string, inside = true, access = 'granted'): StoredFolder {
  return {
    name,
    pickedAt: 1,
    handle: {
      queryPermission: async () => access,
      getFileHandle: async (file: string) => {
        if (!inside) throw new DOMException('absent', 'NotFoundError');
        return { getFile: async () => new File([item.url.split(',')[1]!], file) };
      },
    },
  } as unknown as StoredFolder;
}
beforeEach(() => {
  vi.resetAllMocks();
  downloads.download.mockImplementation(async ({ url, filename }) => {
    expect(await probeSuggestion(url)).toMatchObject({ filename });
    item = { url, filename: 'C:\\Downloads\\' + filename.replaceAll('/', '\\').normalize('NFD'), state: 'complete' };
    return 2;
  });
  downloads.search.mockImplementation(async () => [item]);
});
afterEach(() => vi.useRealTimers());
it('직접 저장은 경로와 파일 내용을 확인하고 확인 파일만 삭제한다', async () => {
  const root = folder('자료');
  expect(await prepareFolder(root, null, root.name)).toEqual({ folder: root, directPath: '자료' });
  expect(await prepareFolder(root, null, '논문/자료')).toEqual({ folder: root, directPath: '논문/자료' });
  expect(downloads.removeFile).toHaveBeenCalledWith(2);
  expect(downloads.erase).toHaveBeenCalledWith({ id: 2 });
  expect(await probeSuggestion(item.url)).toBeUndefined();
  expect(await probeSuggestion('data:,other')).toBeUndefined();
});
it('같은 이름의 다른 폴더에는 임시 폴더를 준비하고 기존 권한도 확인한다', async () => {
  const root = folder('자료', false);
  expect((await prepareFolder(root, null)).folder).toBeNull();
  expect(downloads.download).toHaveBeenCalledOnce();
  expect(item.filename).toContain(AUTO_INBOX);
  expect(item.filename).not.toContain(root.name);
  await expect(prepareFolder(root, null, '잘못된 경로')).rejects.toThrow('wrong relative');
  expect(downloads.download).toHaveBeenCalledOnce();
  const box = folder(AUTO_INBOX);
  expect((await prepareFolder(root, box)).folder).toBe(box);
  expect((await prepareFolder(root, folder(AUTO_INBOX, false))).folder).toBeNull();
  expect((await prepareFolder(root, folder(AUTO_INBOX, true, 'prompt'))).folder).toBeNull();
  await expect(prepareFolder(root, null, '다른/자료')).rejects.toThrow('wrong relative');
  await expect(prepareFolder(folder('자료', true, 'prompt'), null)).rejects.toThrow('permission');
});
it('상대 경로 이탈과 예약 문자, 빈 조각을 거부한다', async () => {
  for (const path of ['../outside', 'a//b', 'a\\b', 'a/./b', '/a', 'c:', ' b'])
    await expect(probeFolder(path)).rejects.toThrow('invalid');
  expect(downloads.download).not.toHaveBeenCalled();
});
it('다른 내용과 읽기 오류를 구분한다', async () => {
  const root = folder('자료');
  const read = vi
    .fn()
    .mockResolvedValueOnce(new File([''], 'x'))
    .mockResolvedValueOnce(new File(['X'.repeat(48)], 'x'))
    .mockRejectedValueOnce(new Error('denied'));
  Object.assign(root.handle, { getFileHandle: async () => ({ getFile: read }) });
  expect(await probeFolder('자료', root)).toBe(false);
  expect(await probeFolder('자료', root)).toBe(false);
  await expect(probeFolder('자료', root)).rejects.toThrow('denied');
  expect(downloads.removeFile).toHaveBeenCalledTimes(3);
});
it('다른 파일을 삭제하지 않으며 중단·경로 변경 시 실패한다', async () => {
  downloads.search
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ state: 'interrupted' }])
    .mockImplementationOnce(() => [{ ...item, url: 'other' }])
    .mockImplementationOnce(() => [{ ...item, filename: 'other.txt' }])
    .mockImplementationOnce(() => [{ ...item, filename: item.filename.replace('box', 'other') }]);
  for (let i = 0; i < 4; i++) await expect(probeFolder('box')).rejects.toThrow();
  expect(downloads.removeFile).not.toHaveBeenCalled();
  await expect(probeFolder('box')).rejects.toThrow('location');
  expect(downloads.removeFile).toHaveBeenCalledOnce();
});
it('확인 다운로드가 끝나지 않으면 취소하고 세션을 비운다', async () => {
  vi.useFakeTimers();
  downloads.search.mockResolvedValue([{ state: 'in_progress' }]);
  const result = expect(probeFolder('box')).rejects.toThrow('timeout');
  await vi.runAllTimersAsync();
  await result;
  expect(downloads.cancel).toHaveBeenCalledWith(2);
  expect(await probeSuggestion(item.url)).toBeUndefined();
});
