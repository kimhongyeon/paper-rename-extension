import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { OrganizerPanel } from './OrganizerPanel';
import { ORGANIZER, RESUME_ORGANIZER } from '../../core/library/organizer-config';
import type { StoredFolder } from '../../core/library/folder-store';
const m = vi.hoisted(() => ({
  save: vi.fn(),
  prepare: vi.fn(),
  probe: vi.fn(),
  load: vi.fn(),
  pick: vi.fn(),
  permission: vi.fn(),
}));
vi.mock('../../core/library/organizer-config', async (original) => ({
  ...(await original<typeof import('../../core/library/organizer-config')>()),
  inboxStore: () => m,
}));
vi.mock('../../core/download/folder-probe', () => ({
  AUTO_INBOX: 'Paper Rename Inbox',
  prepareFolder: m.prepare,
  probeFolder: m.probe,
}));
vi.mock('./library-api', () => ({ createBrowserLibraryApi: () => m }));
vi.mock('wxt/browser', async (original) => {
  const { browser: b } = await original<typeof import('wxt/browser')>();
  return { browser: { ...b, permissions: { request: m.permission } } };
});
const root = { pickedAt: 1, name: '참고자료' } as StoredFolder;
const box = { pickedAt: 2, name: '임시', handle: { queryPermission: vi.fn(), requestPermission: vi.fn() } };
const start = () => render(<OrganizerPanel root={root} rootStatus="persistent" legacy={<span>기존</span>} />);
const click = (s: string) => fireEvent.click(screen.getByText(s));
beforeEach(() => {
  vi.resetAllMocks();
  box.handle.queryPermission.mockResolvedValue('granted');
  m.prepare.mockResolvedValue({ folder: null });
  m.probe.mockResolvedValue(true);
  m.load.mockResolvedValue(box);
  m.pick.mockResolvedValue({ ok: true, folder: box });
  m.permission.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('기존 PDF와 별도로 임시 폴더와 종류, 생성, 발송 동의를 저장하고 다시 켤 수 있다', async () => {
  const view = start();
  click('직접 설정');
  await screen.findByText('임시 폴더 선택');
  click('임시 폴더 선택');
  await screen.findByText('임시 → 참고자료');
  click('논문');
  click('보고서');
  expect(screen.getByText('자동 정리 켜기').closest('button')?.disabled).toBe(true);
  click('논문');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'create' } });
  click('분류에 외부 AI 사용 허용');
  await screen.findByText(/요금이 발생할/);
  click('자동 정리 켜기');
  await screen.findByText('자동 정리 중');
  expect(m.permission).toHaveBeenCalledWith({ permissions: ['notifications'] });
  expect((await browser.storage.local.get(ORGANIZER))[ORGANIZER]).toEqual({
    root: 1,
    inbox: 2,
    mode: 'create',
    paper: true,
    report: false,
    notify: true,
    external: true,
  });
  view.unmount();
  start();
  await screen.findByText('자동 정리 중');
  click('자동 정리 끄기');
  await screen.findByText('자동 정리 켜기');
  click('시스템 알림 켜기');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'flat' } });
  click('자동 정리 켜기');
  await screen.findByText('자동 정리 중');
  expect(m.permission).toHaveBeenCalledOnce();
  expect((await browser.storage.local.get(ORGANIZER))[ORGANIZER]).toMatchObject({ external: false, notify: false });
});
it('임시 폴더 선택 취소·실패·같은 폴더와 알림 거절을 처리한다', async () => {
  m.pick
    .mockResolvedValueOnce({ ok: false, reason: 'aborted' })
    .mockResolvedValueOnce({ ok: false, reason: 'error' })
    .mockResolvedValueOnce({ ok: true, folder: { ...box, name: root.name } });
  start();
  click('직접 설정');
  await screen.findByText('임시 폴더 선택');
  click('임시 폴더 선택');
  await waitFor(() => expect(m.pick).toHaveBeenCalledOnce());
  click('임시 폴더 선택');
  await screen.findByText(/폴더를 연결하지 못했습니다/);
  click('‘Paper Rename Inbox’ 접근 허용');
  await screen.findByText(/지정한 폴더/);
  click('임시 폴더 선택');
  await screen.findByText('임시 → 참고자료');
  m.permission.mockRejectedValue(new Error());
  click('자동 정리 켜기');
  await screen.findByText(/팝업에만 표시/);
  expect(await screen.findByText('자동 정리 중')).toBeTruthy();
});
const saved = { root: 1, inbox: 2, mode: 'flat', paper: true, report: true, external: false, notify: false };
it('임시 폴더 권한을 다시 받아 대기 작업을 깨우고 저장 실패 시 상태를 유지한다', async () => {
  await browser.storage.local.set({ [ORGANIZER]: saved });
  box.handle.queryPermission.mockResolvedValue('prompt');
  box.handle.requestPermission.mockResolvedValueOnce('denied').mockResolvedValue('granted');
  start();
  await screen.findByText('권한 다시 허용');
  click('권한 다시 허용');
  await waitFor(() => expect(box.handle.requestPermission).toHaveBeenCalledOnce());
  click('권한 다시 허용');
  await waitFor(() => expect(screen.queryByText('권한 다시 허용')).toBeNull());
  expect((await browser.storage.session.get(RESUME_ORGANIZER))[RESUME_ORGANIZER]).toBeTruthy();
  vi.spyOn(browser.storage.local, 'remove').mockRejectedValueOnce(new Error());
  click('자동 정리 끄기');
  await screen.findByText('저장하지 못했습니다.');
});
it('다른 폴더나 뒤늦은 조회, 저장소 오류를 구분한다', async () => {
  await browser.storage.local.set({ [ORGANIZER]: saved });
  m.load
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...box, pickedAt: 3 })
    .mockRejectedValueOnce(new Error());
  const one = start();
  await waitFor(() => expect(m.load).toHaveBeenCalledOnce());
  one.unmount();
  const two = start();
  await waitFor(() => expect(m.load).toHaveBeenCalledTimes(2));
  two.unmount();
  start();
  await screen.findByText('연결된 폴더를 읽지 못했습니다.');
});
it('화면을 닫은 뒤 끝난 임시 폴더 조회는 무시한다', async () => {
  await browser.storage.local.set({ [ORGANIZER]: saved });
  const later = Promise.withResolvers<null>();
  m.load.mockReturnValue(later.promise);
  const view = start();
  await waitFor(() => expect(m.load).toHaveBeenCalledOnce());
  view.unmount();
  later.resolve(null);
  await later.promise;
});
it('두 폴더 모두 재시작 후 접근한 경우에만 유지됨을 표시한다', async () => {
  await browser.storage.local.set({
    [ORGANIZER]: saved,
    organizerInboxStartupAccess: { pickedAt: 2, access: 'granted', at: 10 },
  });
  const view = start();
  await screen.findByText(/두 폴더 모두 사용할/);
  view.rerender(<OrganizerPanel root={root} rootStatus="session" legacy={null} />);
  await screen.findByText(/다음에 Chrome을 열면/);
  expect(screen.queryByText(/두 폴더 모두 사용할/)).toBeNull();
  view.rerender(<OrganizerPanel root={root} rootStatus="needs-permission" legacy={null} />);
  await screen.findByText(/두 폴더가 함께/);
  view.rerender(<OrganizerPanel root={root} rootStatus="unusable" legacy={null} />);
  await screen.findByText(/두 폴더가 함께/);
});
it('직접 저장할 때 같은 핸들을 사용하고 상대 경로를 확인한다', async () => {
  m.prepare.mockRejectedValueOnce(new Error()).mockResolvedValue({ folder: root, directPath: '연구/참고자료' });
  start();
  click('다운로드 안');
  click('직접 설정');
  await screen.findByText(/저장 위치를 확인하지/);
  click('직접 설정');
  await screen.findByText(/바로 저장합니다/);
  expect(screen.queryByText(/접근 허용/)).toBeNull();
  click('고급 설정');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '연구/참고자료' } });
  click('위치 다시 확인');
  await waitFor(() => expect(m.prepare).toHaveBeenLastCalledWith(root, box, '연구/참고자료'));
  click('자동 정리 켜기');
  await screen.findByText('자동 정리 중');
  expect(m.save).toHaveBeenCalledWith(root.handle, root.pickedAt);
  expect((await browser.storage.local.get(ORGANIZER))[ORGANIZER]).toMatchObject({
    directPath: '연구/참고자료',
    inbox: 1,
  });
});
it('자동 생성 폴더를 확인한 뒤에만 연결한다', async () => {
  const auto = { ...box, name: 'Paper Rename Inbox' };
  m.pick.mockResolvedValue({ ok: true, folder: auto });
  m.probe.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(false);
  start();
  click('직접 설정');
  const grant = await screen.findByText('‘Paper Rename Inbox’ 접근 허용');
  fireEvent.click(grant);
  await screen.findByText(/저장 위치를 확인하지/);
  fireEvent.click(grant);
  await screen.findByText(/지정한 폴더/);
  fireEvent.click(grant);
  await screen.findByText('Paper Rename Inbox → 참고자료');
  click('위치 다시 확인');
  await waitFor(() => expect(m.prepare).toHaveBeenCalledTimes(2));
  expect(m.prepare).toHaveBeenLastCalledWith(root, box, undefined);
});
const fresh = () => render(<OrganizerPanel newlyPicked root={root} rootStatus="session" legacy={null} />);
it('새 폴더를 고른 뒤 나중에를 누르면 새 파일이나 권한 요청이 없다', async () => {
  fresh();
  click('나중에');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.permission).not.toHaveBeenCalled();
  click('새 다운로드를 참고자료에 모으기');
  expect(screen.getByRole('dialog')).toBeTruthy();
});
it('새 폴더에 직접 저장할 때 동의 한 번으로 켠다', async () => {
  m.prepare.mockResolvedValue({ folder: root, directPath: root.name });
  fresh();
  click('다운로드 안');
  click('다운로드 밖');
  expect(screen.queryByRole('textbox')).toBeNull();
  click('다운로드 안');
  expect(screen.getByRole('textbox')).toHaveProperty('value', root.name);
  expect(screen.queryByText('Paper Rename Inbox')).toBeNull();
  click('시스템 알림 켜기');
  click('자동 정리 시작');
  await waitFor(() => expect(m.prepare).toHaveBeenCalledWith(root, box, root.name));
  await screen.findByText('자동 정리 중');
  expect(m.pick).not.toHaveBeenCalled();
  expect(m.permission).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect((await browser.storage.local.get(ORGANIZER))[ORGANIZER]).toMatchObject({
    root: 1,
    inbox: 1,
    directPath: root.name,
    mode: 'existing',
    external: false,
    notify: false,
  });
});
it('외부 폴더는 동의 후 선택 창을 바로 열고 올바른 임시 폴더를 고르면 자동으로 켠다', async () => {
  m.pick
    .mockResolvedValueOnce({ ok: false, reason: 'aborted' })
    .mockResolvedValue({ ok: true, folder: { ...box, name: 'Paper Rename Inbox' } });
  fresh();
  expect(screen.getByRole('radio', { name: '다운로드 밖' })).toHaveProperty('checked', true);
  expect(screen.getByText('Paper Rename Inbox')).toBeTruthy();
  expect(screen.getByText(/다음 창에서 이 폴더/)).toBeTruthy();
  expect(m.pick).not.toHaveBeenCalled();
  click('Paper Rename Inbox 선택');
  await waitFor(() => expect(m.pick).toHaveBeenCalledOnce());
  expect(m.prepare).toHaveBeenCalledWith(root, box, undefined);
  expect(m.save).not.toHaveBeenCalled();
  click('Paper Rename Inbox 선택');
  await screen.findByText('자동 정리 중');
  expect(m.prepare).toHaveBeenCalledOnce();
  expect(m.probe).toHaveBeenCalledWith('Paper Rename Inbox', expect.objectContaining({ pickedAt: 2 }));
  expect(m.save).toHaveBeenCalledWith(box.handle, 2);
});
it('이전 폴더의 자동 정리 설정이 새 폴더 연결이나 재시도를 방해하지 않는다', async () => {
  await browser.storage.local.set({ [ORGANIZER]: { ...saved, root: 10 } });
  m.prepare.mockResolvedValue({ folder: box });
  m.save.mockRejectedValueOnce(new Error());
  fresh();
  click('Paper Rename Inbox 선택');
  await screen.findByText('저장하지 못했습니다.');
  expect(screen.queryByText('자동 정리 중')).toBeNull();
  click('Paper Rename Inbox 선택');
  await screen.findByText('자동 정리 중');
  expect(m.pick).not.toHaveBeenCalled();
});
