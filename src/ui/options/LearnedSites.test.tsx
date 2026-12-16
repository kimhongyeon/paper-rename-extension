// 5.5: 옵션의 "사이트별 추출 규칙". 규칙을 보이고, 고친 규칙은 저장 전에 검사하며(정규식·다른 칸은 받지 않는다), 지울 수 있다.
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SiteList, type LearnedEntry, type LearnedSitesApi } from './LearnedSites';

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

describe('사이트별 추출 규칙(5.5)', () => {
  it('첫 조회 전에 화면을 닫으면 저장된 규칙을 읽지 않는다', async () => {
    const api = fakeApi();
    const view = render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    view.unmount();
    await act(async () => {});
    expect(api.list).not.toHaveBeenCalled();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('규칙 목록을 읽지 못하면 빈 목록으로 보이지 않고 다시 읽을 수 있다', async () => {
    const api = fakeApi();
    api.list.mockRejectedValueOnce(new Error('storage unavailable'));
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    expect(await screen.findByText('저장된 추출 규칙을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText('추출 규칙 없음')).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText(ENTRY.host)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('목록을 다시 읽지 못하면 이전 규칙을 확정된 최신 정보처럼 보여 주지 않는다', async () => {
    const api = fakeApi();
    api.list.mockResolvedValueOnce([ENTRY]).mockRejectedValueOnce(new Error('storage unavailable'));
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    await userEvent.click(await screen.findByRole('button', { name: '규칙 삭제' }));
    expect(await screen.findByText('저장된 추출 규칙을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText(ENTRY.host)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByText(ENTRY.host)).toBeNull();
  });

  it.each(['success', 'failure'])('이전 규칙 조회의 늦은 %s 응답은 새 목록을 덮지 않는다', async (outcome) => {
    const old = Promise.withResolvers<LearnedEntry[]>();
    const previousApi = fakeApi();
    previousApi.list.mockReturnValueOnce(old.promise);
    const nextApi = fakeApi([{ ...ENTRY, host: 'new.example.org' }]);
    const props = { sites: [], renderAllowed: () => null, renderBuiltin: () => null };
    const view = render(<SiteList {...props} api={previousApi} />);
    await waitFor(() => expect(previousApi.list).toHaveBeenCalledOnce());
    view.rerender(<SiteList {...props} api={nextApi} />);
    expect(await screen.findByText('new.example.org')).toBeTruthy();
    await act(async () => {
      if (outcome === 'success') old.resolve([ENTRY]);
      else old.reject(new Error('late read failure'));
    });
    expect(screen.getByText('new.example.org')).toBeTruthy();
    expect(screen.queryByText(ENTRY.host)).toBeNull();
    expect(screen.queryByText('저장된 추출 규칙을 읽지 못했습니다.')).toBeNull();
    expect(previousApi.save).not.toHaveBeenCalled();
    expect(nextApi.save).not.toHaveBeenCalled();
  });

  it('이전 목록의 늦은 성공은 새 조회의 오류를 지우지 않는다', async () => {
    const old = Promise.withResolvers<LearnedEntry[]>();
    const previousApi = fakeApi();
    previousApi.list.mockReturnValueOnce(old.promise);
    const nextApi = fakeApi();
    nextApi.list.mockRejectedValueOnce(new Error('latest read failure'));
    const props = { sites: [], renderAllowed: () => null, renderBuiltin: () => null };
    const view = render(<SiteList {...props} api={previousApi} />);
    await waitFor(() => expect(previousApi.list).toHaveBeenCalledOnce());
    view.rerender(<SiteList {...props} api={nextApi} />);
    expect(await screen.findByText('저장된 추출 규칙을 읽지 못했습니다.')).toBeTruthy();
    await act(async () => old.resolve([ENTRY]));
    expect(screen.getByText('저장된 추출 규칙을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText(ENTRY.host)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText(ENTRY.host)).toBeTruthy();
  });
  it('목록을 보이고, 지우면 목록에서 빠진다', async () => {
    const api = fakeApi();
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    expect(await screen.findByText('journal.hanbit.example.org')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '규칙 삭제' }));
    expect(api.save).toHaveBeenCalledWith('journal.hanbit.example.org', null);
    await waitFor(() => expect(screen.queryByText(ENTRY.host)).toBeNull());
  });

  it('고친 규칙은 검사를 통과해야 저장한다', async () => {
    const api = fakeApi();
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    await userEvent.click(await screen.findByRole('button', { name: '규칙 편집' }));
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

  it.each([
    ['필드만 있는 규칙', { fields: { title: [{ selector: 'h1' }] } }],
    ['라벨만 있는 규칙', { labels: { 간행물: 'containerTitle' as const } }],
  ])('%s을 편집할 때 없는 항목을 만들지 않고 그대로 저장한다', async (_name, rule) => {
    const api = fakeApi([{ host: ENTRY.host, at: ENTRY.at, ...rule }]);
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    await userEvent.click(await screen.findByRole('button', { name: '규칙 편집' }));
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(JSON.parse(box.value)).toEqual(rule);
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(ENTRY.host, rule));
  });

  it('규칙 저장이 실패하면 편집 내용을 유지하고 취소할 수 있다', async () => {
    const api = fakeApi();
    api.save.mockResolvedValueOnce(false);
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    await userEvent.click(await screen.findByRole('button', { name: '규칙 편집' }));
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
    render(<SiteList api={api} sites={[]} renderAllowed={() => null} renderBuiltin={() => null} />);
    await userEvent.click(await screen.findByRole('button', { name: '규칙 삭제' }));
    expect(await screen.findByText('저장하지 못했습니다.')).toBeTruthy();
    expect(screen.getByText('journal.hanbit.example.org')).toBeTruthy();
    expect(api.list).toHaveBeenCalledOnce();
  });
});

it('기본 사이트와 프록시, 직접 허용한 사이트에 규칙을 한 번씩 표시하고 삭제해도 허용은 유지한다', async () => {
  const api = fakeApi([ENTRY, { ...ENTRY, host: 'www.kci.go.kr' }, { ...ENTRY, host: 'other.example.org' }]);
  render(
    <SiteList
      api={api}
      sites={[
        { origin: 'https://*.example.org', kind: 'proxy' },
        { origin: 'https://' + ENTRY.host, kind: 'site' },
      ]}
      renderAllowed={(site) => site.origin}
      renderBuiltin={(site) => site.id}
    />,
  );
  const row = (name: string) => screen.getByText(name).closest('li')!;
  await screen.findByText('www.kci.go.kr');
  expect(row('kci').textContent).toContain('www.kci.go.kr');
  expect(row('https://*.example.org').textContent).toContain('other.example.org');
  expect(screen.getAllByText('사용자 지정 추출 규칙')).toHaveLength(3);
  const exact = row('https://' + ENTRY.host);
  await userEvent.click(within(exact).getByRole('button', { name: '규칙 삭제' }));
  expect(await within(exact).findByText('추출 규칙 없음')).toBeTruthy();
  expect(api.save).toHaveBeenCalledWith(ENTRY.host, null);
});
