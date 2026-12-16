import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { OrganizerNotice } from './OrganizerNotice';
import { ORGANIZER, ORGANIZED, RESUME_ORGANIZER } from '../../core/library/organizer-config';
const m = vi.hoisted(() => ({ root: vi.fn(), inbox: vi.fn() }));
vi.mock('../../core/library/folder-store', async (original) => ({
  ...(await original<typeof import('../../core/library/folder-store')>()),
  createFolderStore: (_: unknown, key: string) => ({ load: key === 'inbox' ? m.inbox : m.root }),
}));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
it('처음 열 때만 안내하고 설정으로 연결하거나 닫을 수 있다', async () => {
  const open = vi.fn();
  const v = render(<OrganizerNotice open={open} />);
  fireEvent.click(await screen.findByText('폴더 정리 설정'));
  expect(open).toHaveBeenCalledOnce();
  v.unmount();
  render(<OrganizerNotice open={open} />);
  await waitFor(() => expect(m.root).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('폴더 정리 설정')).toBeNull();
});
it('두 권한을 차례로 요청하고 최종 경로를 즉시 갱신한다', async () => {
  const handle = {
    queryPermission: vi.fn().mockResolvedValue('prompt'),
    requestPermission: vi.fn().mockResolvedValueOnce('denied').mockResolvedValue('granted'),
  };
  m.root.mockResolvedValue({ handle, name: '참고자료', pickedAt: 1 });
  m.inbox.mockResolvedValue({ handle, name: '임시', pickedAt: 2 });
  await browser.storage.local.set({
    [ORGANIZER]: { root: 1, inbox: 2, mode: 'flat', paper: true, report: true, external: false, notify: false },
  });
  render(<OrganizerNotice open={vi.fn()} />);
  fireEvent.click(await screen.findByText('허용하고 계속'));
  await screen.findByText('권한을 받지 못했습니다.');
  fireEvent.click(screen.getByText('허용하고 계속'));
  await screen.findByText(/임시 접근/);
  fireEvent.click(screen.getByText('허용하고 계속'));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect((await browser.storage.session.get(RESUME_ORGANIZER))[RESUME_ORGANIZER]).toBeTruthy();
  handle.queryPermission.mockResolvedValue('granted');
  await act(async () => {
    await browser.storage.local.set({
      [ORGANIZED]: ['saved', 'failed', 'fallback'].map((status, i) => ({
        status,
        file: i + '.pdf',
        at: 1,
        folder: '참고자료/논문',
      })),
    });
  });
  await screen.findByText(/최근 저장 위치/);
  expect(screen.getByText(/자동 정리를 마치지/)).toBeTruthy();
});
it('팝업이 먼저 닫히거나 저장소가 잠겨도 늦은 결과를 무시한다', async () => {
  m.root.mockRejectedValueOnce(new Error());
  const a = render(<OrganizerNotice open={vi.fn()} />);
  a.unmount();
  await waitFor(() => expect(m.root).toHaveBeenCalledOnce());
  render(<OrganizerNotice open={vi.fn()} />).unmount();
});
