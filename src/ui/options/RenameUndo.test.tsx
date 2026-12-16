import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeFs } from '../../../tests/helpers/fake-fs';
import * as undo from '../../core/library/rename-undo';
import { RenameUndo } from './RenameUndo';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('되돌리기 실패에 상세 사유가 없어도 일반 오류를 표시하고 파일과 기록을 보존한다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  vi.spyOn(undo, 'undoRun').mockResolvedValueOnce({ outcomes: [{ id: 1, entry, status: 'failed' }], stopped: null });
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText(/돌리지 못함: 바꾸지 못함/)).toBeTruthy();
  expect(fake.read('b.pdf')).toBe('원본');
  expect(journal.drop).not.toHaveBeenCalled();
});

it('예상치 못한 빈 실행에서도 진행 표시의 최댓값을 유효하게 유지한다', async () => {
  const fake = createFakeFs();
  const pending = Promise.withResolvers<{ maxChars: number; maxBytes: number }>();
  const journal = { records: vi.fn().mockResolvedValue([]), drop: vi.fn() };
  vi.spyOn(undo, 'undoRuns').mockReturnValue({ runs: [{ runId: 'empty', records: [], at: 1 }], others: 0 });
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={() => pending.promise}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  const progress = await screen.findByRole('progressbar');
  expect(progress).toHaveProperty('max', 1);
  expect(progress).toHaveProperty('value', 0);
  await act(async () => pending.resolve({ maxChars: 180, maxBytes: 235 }));
  expect(journal.drop).not.toHaveBeenCalled();
  expect(fake.list()).toEqual([]);
});

it('되돌리기를 멈추면 파일과 실행 기록을 보존한다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const pending = Promise.withResolvers<{ maxChars: number; maxBytes: number }>();
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  const busy = vi.fn();
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={() => pending.promise}
      disabled={false}
      version={0}
      onBusy={busy}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  await userEvent.click(await screen.findByRole('button', { name: '멈추기' }));
  await act(async () => pending.resolve({ maxChars: 180, maxBytes: 235 }));
  expect(await screen.findByText('멈췄습니다. 나머지는 되돌리지 않았습니다.')).toBeTruthy();
  expect(fake.read('b.pdf')).toBe('원본');
  expect(journal.drop).not.toHaveBeenCalled();
  expect(busy.mock.calls).toEqual([[true], [false]]);
});

it('되돌리기 설정을 기다리다 화면을 닫으면 파일과 기록을 보존한다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const pending = Promise.withResolvers<{ maxChars: number; maxBytes: number }>();
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  const view = render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={() => pending.promise}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  await screen.findByRole('button', { name: '멈추기' });
  view.unmount();
  await act(async () => pending.resolve({ maxChars: 180, maxBytes: 235 }));
  expect(fake.read('b.pdf')).toBe('원본');
  expect(fake.read('a.pdf')).toBeNull();
  expect(journal.drop).not.toHaveBeenCalled();
});

it('폴더 권한 요청이 실패하면 파일과 기록을 건드리지 않는다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  vi.spyOn(fake.root, 'requestPermission').mockRejectedValue(new Error('permission failed'));
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText('폴더 권한을 받지 못해 되돌리지 않았습니다.')).toBeTruthy();
  expect(fake.read('b.pdf')).toBe('원본');
  expect(journal.drop).not.toHaveBeenCalled();
});

it('폴더 권한 요청이 즉시 실패해도 파일을 보존하고 다시 시도할 수 있다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const request = vi.spyOn(fake.root, 'requestPermission').mockImplementationOnce(() => {
    throw new Error('permission unavailable');
  });
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText('폴더 권한을 받지 못해 되돌리지 않았습니다.')).toBeTruthy();
  expect(fake.read('b.pdf')).toBe('원본');
  expect(journal.drop).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText(/1건을 돌렸습니다/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
  expect(fake.read('a.pdf')).toBe('원본');
});

it('화면이 갱신되기 전 되돌리기를 연속 클릭해도 권한과 기록을 한 번만 처리한다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const permission = Promise.withResolvers<PermissionState>();
  const request = vi.spyOn(fake.root, 'requestPermission').mockReturnValue(permission.promise);
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  const button = await screen.findByRole('button', { name: '이 실행 되돌리기' });
  act(() => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(request).toHaveBeenCalledOnce();
  await act(async () => permission.resolve('granted'));
  expect(await screen.findByText(/1건을 돌렸습니다/)).toBeTruthy();
  expect(journal.drop).toHaveBeenCalledTimes(1);
  expect(fake.read('a.pdf')).toBe('원본');
});

it('되돌리기 권한을 기다리는 동안 다른 작업과 중복 요청을 막고 거절 후 다시 허용한다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const permission = Promise.withResolvers<PermissionState>();
  const request = vi.spyOn(fake.root, 'requestPermission').mockReturnValueOnce(permission.promise);
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockResolvedValue(undefined),
  };
  const busy = vi.fn();
  render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={busy}
      onUndone={vi.fn()}
    />,
  );
  const button = await screen.findByRole('button', { name: '이 실행 되돌리기' });
  await userEvent.click(button);
  expect(button).toHaveProperty('disabled', true);
  expect(busy).toHaveBeenLastCalledWith(true);
  await userEvent.click(button);
  expect(request).toHaveBeenCalledOnce();
  expect(journal.drop).not.toHaveBeenCalled();
  await act(async () => permission.resolve('denied'));
  expect(await screen.findByText('폴더 권한을 받지 못해 되돌리지 않았습니다.')).toBeTruthy();
  expect(button).toHaveProperty('disabled', false);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(fake.read('b.pdf')).toBe('원본');
  await userEvent.click(button);
  expect(await screen.findByText(/1건을 돌렸습니다/)).toBeTruthy();
  expect(fake.read('a.pdf')).toBe('원본');
});

it('권한을 기다리다 화면을 닫으면 나중에 허용돼도 이전 폴더를 되돌리지 않는다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const permission = Promise.withResolvers<PermissionState>();
  vi.spyOn(fake.root, 'requestPermission').mockReturnValue(permission.promise);
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  const view = render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  view.unmount();
  await act(async () => permission.resolve('granted'));
  expect(fake.read('b.pdf')).toBe('원본');
  expect(journal.drop).not.toHaveBeenCalled();
});

it('기록을 처음 읽지 못해도 나중에 다시 읽으면 오류 안내를 지운다', async () => {
  const fake = createFakeFs();
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi
      .fn()
      .mockRejectedValueOnce(new Error('read'))
      .mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn(),
  };
  const props = {
    folder,
    journal,
    limits: async () => ({ maxChars: 180, maxBytes: 235 }),
    disabled: false,
    onBusy: vi.fn(),
    onUndone: vi.fn(),
  };
  const view = render(<RenameUndo {...props} version={0} />);
  expect(await screen.findByText('실행 기록을 읽지 못했습니다.')).toBeTruthy();
  view.rerender(<RenameUndo {...props} version={1} />);
  expect(await screen.findByRole('button', { name: '이 실행 되돌리기' })).toBeTruthy();
  expect(screen.queryByText('실행 기록을 읽지 못했습니다.')).toBeNull();
});

it('다른 폴더 기록을 지우지 못하면 오류를 알리고 다시 시도할 수 있다', async () => {
  const fake = createFakeFs();
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = { runId: 'r1', pickedAt: 7, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockRejectedValue(new Error('write')),
  };
  render(
    <RenameUndo
      folder={folder}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '그 기록 지우기' }));
  expect(await screen.findByText('되돌리기를 마치지 못했습니다.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '그 기록 지우기' })).toBeTruthy();
});

it('원래 이름이 이미 있으면 번호를 붙여 복원하고 화면에 알린다', async () => {
  const fake = createFakeFs();
  fake.put('a.pdf', '기존');
  fake.put('b.pdf', '복원');
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <RenameUndo
      folder={folder}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText(/원래 이름에 다른 파일이 있어 번호를 붙임/)).toBeTruthy();
  expect(fake.read('a.pdf')).toBe('기존');
  expect(fake.read('a (2).pdf')).toBe('복원');
});

it('되돌릴 파일이 사용 중이면 실패 사유를 표시하고 기록을 유지한다', async () => {
  const fake = createFakeFs({
    moveError: () => Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' }),
  });
  fake.put('b.pdf', '원본');
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  render(
    <RenameUndo
      folder={folder}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText(/돌리지 못함:.*기록은 남김/)).toBeTruthy();
  expect(journal.drop).not.toHaveBeenCalled();
  expect(fake.read('b.pdf')).toBe('원본');
});

it('빈 폴더 생성 기록을 되돌리면 폴더 경로를 표시한다', async () => {
  const fake = createFakeFs();
  fake.put('2024/temp.pdf');
  await fake.root.getDirectoryHandle('2024').then((dir) => dir.removeEntry('temp.pdf'));
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = {
    runId: 'r1',
    pickedAt: 42,
    dir: [],
    from: '2024',
    to: '2024',
    op: 'mkdir' as const,
    state: 'done' as const,
    at: 1,
  };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <RenameUndo
      folder={folder}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  await screen.findByText(/빈 폴더를 지움/);
  expect(document.querySelector('[data-undo-line="folder-removed"]')?.textContent).toContain('2024/');
  expect(fake.list()).not.toContain('2024');
});

it('파일명 제한을 읽지 못하면 파일과 기록을 유지하고 화면을 다시 사용할 수 있다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = { records: vi.fn().mockResolvedValue([{ id: 1, entry }]), drop: vi.fn() };
  const busy = vi.fn();
  const undone = vi.fn();
  render(
    <RenameUndo
      folder={folder}
      journal={journal}
      limits={async () => {
        throw new Error('limits');
      }}
      disabled={false}
      version={0}
      onBusy={busy}
      onUndone={undone}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText('되돌리기를 마치지 못했습니다.')).toBeTruthy();
  expect(fake.read('b.pdf')).toBe('원본');
  expect(journal.drop).not.toHaveBeenCalled();
  expect(busy.mock.calls).toEqual([[true], [false]]);
  expect(undone).toHaveBeenCalledOnce();
});

it('파일은 돌렸지만 기록을 지우지 못하면 중단 사유를 보여준다', async () => {
  const fake = createFakeFs();
  fake.put('b.pdf', '원본');
  const folder = { handle: fake.root, name: '논문', pickedAt: 42 };
  const entry = { runId: 'r1', pickedAt: 42, dir: [], from: 'a.pdf', to: 'b.pdf', state: 'done' as const, at: 1 };
  const journal = {
    records: vi.fn().mockResolvedValue([{ id: 1, entry }]),
    drop: vi.fn().mockRejectedValue(new Error('write')),
  };
  render(
    <RenameUndo
      folder={folder}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  await userEvent.click(await screen.findByRole('button', { name: '이 실행 되돌리기' }));
  expect(await screen.findByText('기록을 지우지 못해 멈췄습니다.')).toBeTruthy();
  expect(fake.read('a.pdf')).toBe('원본');
});

it('화면을 닫은 뒤 기록 조회가 완료돼도 결과를 표시하지 않는다', async () => {
  const fake = createFakeFs();
  const pending = Promise.withResolvers<never[]>();
  const journal = { records: vi.fn(() => pending.promise), drop: vi.fn() };
  const view = render(
    <RenameUndo
      folder={{ handle: fake.root, name: '논문', pickedAt: 42 }}
      journal={journal}
      limits={async () => ({ maxChars: 180, maxBytes: 235 })}
      disabled={false}
      version={0}
      onBusy={vi.fn()}
      onUndone={vi.fn()}
    />,
  );
  view.unmount();
  pending.resolve([]);
  await pending.promise;
  expect(screen.queryByText('되돌리기')).toBeNull();
});
