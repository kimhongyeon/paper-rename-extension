// 5.5: 옵션의 "학습한 사이트". 규칙을 보이고, 고친 규칙은 저장 전에 검사하며(정규식·다른 칸은 받지 않는다), 지울 수 있다.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LearnedSites, type LearnedEntry, type LearnedSitesApi } from './LearnedSites';

afterEach(cleanup);

const ENTRY: LearnedEntry = {
  host: 'journal.hanbit.example.org',
  at: 1,
  fields: { title: [{ selector: 'h2.paper-heading' }] },
  labels: { 간행물: 'containerTitle' },
};

function fakeApi(entries: LearnedEntry[] = [ENTRY]) {
  let current = [...entries];
  return {
    list: vi.fn(async () => current),
    save: vi.fn(async (host: string, adapter: unknown) => {
      current = adapter ? current : current.filter((entry) => entry.host !== host);
      return true;
    }),
  } satisfies LearnedSitesApi;
}

describe('학습한 사이트(5.5)', () => {
  it('목록을 보이고, 지우면 목록에서 빠진다', async () => {
    const api = fakeApi();
    render(<LearnedSites api={api} />);
    expect(await screen.findByText('journal.hanbit.example.org')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    expect(api.save).toHaveBeenCalledWith('journal.hanbit.example.org', null);
    expect(await screen.findByText('학습한 사이트가 없습니다.')).toBeTruthy();
  });

  it('고친 규칙은 검사를 통과해야 저장한다', async () => {
    const api = fakeApi();
    render(<LearnedSites api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '고치기' }));
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: '{ nope' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByText('JSON 형식이 아닙니다.')).toBeTruthy();
    fireEvent.change(box, {
      target: { value: JSON.stringify({ fields: { title: [{ selector: 'h2', pattern: '(a+)+$' }] } }) },
    });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('alert').textContent).toContain('pattern');
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: JSON.stringify({ fields: { title: [{ selector: 'h1.title' }] } }) } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith('journal.hanbit.example.org', {
        fields: { title: [{ selector: 'h1.title' }] },
      }),
    );
  });

  it('규칙 저장이 실패하면 편집 내용을 유지하고 취소할 수 있다', async () => {
    const api = fakeApi();
    api.save.mockResolvedValueOnce(false);
    render(<LearnedSites api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '고치기' }));
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    const draft = JSON.stringify({ fields: { title: [{ selector: 'h1.title' }] } });
    fireEvent.change(box, { target: { value: draft } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('저장하지 못했습니다.')).toBeTruthy();
    expect(box.value).toBe(draft);
    expect(api.list).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('journal.hanbit.example.org')).toBeTruthy();
  });

  it('삭제가 실패하면 기존 목록을 유지한다', async () => {
    const api = fakeApi();
    api.save.mockResolvedValueOnce(false);
    render(<LearnedSites api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '지우기' }));
    expect(await screen.findByText('저장하지 못했습니다.')).toBeTruthy();
    expect(screen.getByText('journal.hanbit.example.org')).toBeTruthy();
    expect(api.list).toHaveBeenCalledOnce();
  });
});
