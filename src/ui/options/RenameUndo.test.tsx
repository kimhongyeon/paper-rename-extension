import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeFs } from '../../../tests/helpers/fake-fs';
import { RenameUndo } from './RenameUndo';

afterEach(cleanup);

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
