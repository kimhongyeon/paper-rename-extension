// 6.9(PLAN.md 12.5): 옵션 "폴더 정리" 탭의 다운로드 후 자동 보정. 켤 수 있는 조건(저장 폴더 = 고른 폴더), 켜기·끄기,
// 전송 알림(Crossref·모델), 권한 안내, 최근 결과, 영어 화면.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FolderHandle, StoredFolder } from '../../core/library/folder-store';
import { AutoFixSection } from './AutoFixSection';
import type { AutoFixApi, AutoFixState } from './auto-fix-api';
import { useUiLanguage } from '../../../tests/helpers/fake-i18n';

afterEach(cleanup);

const FOLDER: StoredFolder = {
  handle: { kind: 'directory', name: '논문' } as unknown as FolderHandle,
  name: '논문',
  pickedAt: 1,
};

function fakeApi(state: Partial<AutoFixState> = {}, overrides: Partial<AutoFixApi> = {}) {
  let current: AutoFixState = {
    enabled: false,
    downloadFolder: 'papers/논문',
    useCrossref: true,
    external: null,
    log: [],
    ...state,
  };
  let listener: (() => void) | null = null;
  const api = {
    load: vi.fn(async () => current),
    save: vi.fn(async (enabled: boolean) => {
      current = { ...current, enabled };
    }),
    watch: vi.fn((onChange: () => void) => {
      listener = onChange;
      return () => {
        listener = null;
      };
    }),
    ...overrides,
  } satisfies AutoFixApi;
  return {
    api,
    push(next: Partial<AutoFixState>) {
      current = { ...current, ...next };
      listener?.();
    },
  };
}

const toggle = () => screen.findByRole('checkbox', { name: '다운로드 후 자동 보정 켜기' });

describe('다운로드 후 자동 보정(6.9)', () => {
  it('저장 폴더가 고른 폴더와 같으면 켤 수 있고, 켜면 저장한다', async () => {
    const { api } = fakeApi();
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = await toggle();
    expect((box as HTMLInputElement).disabled).toBe(false);
    expect(document.querySelector('[data-autofix-ready]')).toBeNull();
    expect(screen.getByText(/papers\/논문/)).toBeTruthy();
    await userEvent.click(box);
    expect(api.save).toHaveBeenCalledWith(true);
    await waitFor(() => expect((box as HTMLInputElement).checked).toBe(true));
  });

  it('조건이 안 맞으면 켤 수 없고 이유를 보인다', async () => {
    const cases: [Partial<AutoFixState>, StoredFolder | null, string, RegExp][] = [
      [{ downloadFolder: 'papers' }, FOLDER, 'mismatch', /저장 폴더\(papers\)의 마지막 이름이 고른 폴더 이름\(논문\)/],
      [{ downloadFolder: '' }, FOLDER, 'no-download-folder', /고른 폴더 이름\(논문\)으로 정해야/],
      [{ downloadFolder: '{year}/논문' }, FOLDER, 'year-folder', /연도 자리/],
      [{}, null, 'no-folder', /먼저 정리할 폴더를 고르세요/],
    ];
    for (const [state, folder, readiness, text] of cases) {
      render(<AutoFixSection folder={folder} status="persistent" api={fakeApi(state).api} />);
      expect(((await toggle()) as HTMLInputElement).disabled).toBe(true);
      const reason = document.querySelector('[data-autofix-ready]');
      expect(reason?.getAttribute('data-autofix-ready')).toBe(readiness);
      expect(reason?.textContent).toMatch(text);
      cleanup();
    }
  });

  it('켜 둔 채 조건이 깨져도 끌 수는 있다', async () => {
    const { api } = fakeApi({ enabled: true, downloadFolder: 'papers' });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = (await toggle()) as HTMLInputElement;
    expect(box.disabled).toBe(false);
    await userEvent.click(box);
    expect(api.save).toHaveBeenCalledWith(false);
  });

  it('전송 알림: Crossref·내장/외부 모델', async () => {
    render(<AutoFixSection folder={FOLDER} status="persistent" api={fakeApi().api} />);
    await toggle();
    const notice = () => document.querySelector('[data-notice="autofix"]')?.textContent ?? '';
    expect(notice()).toContain('DOI만 api.crossref.org로');
    expect(notice()).toContain('내장 AI가 PDF 앞 두 쪽');
    cleanup();
    render(
      <AutoFixSection
        folder={FOLDER}
        status="persistent"
        api={fakeApi({ useCrossref: false, external: 'anthropic' }).api}
      />,
    );
    await toggle();
    expect(notice()).toContain('Crossref가 꺼져');
    expect(notice()).toMatch(/Anthropic.*로 보냅니다/);
  });

  it('켜져 있는데 권한이 지속이 아니면 안내한다', async () => {
    render(<AutoFixSection folder={FOLDER} status="session" api={fakeApi({ enabled: true }).api} />);
    await toggle();
    expect(document.querySelector('[data-autofix-permission]')).toBeTruthy();
    cleanup();
    render(<AutoFixSection folder={FOLDER} status="persistent" api={fakeApi({ enabled: true }).api} />);
    await toggle();
    expect(document.querySelector('[data-autofix-permission]')).toBeNull();
  });

  it('최근 결과를 보이고, 바뀌면 다시 읽는다', async () => {
    const { api, push } = fakeApi();
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    await toggle();
    expect(screen.queryByText('최근 결과')).toBeNull();
    push({
      log: [
        { at: 3, downloadId: 3, file: 'c.pdf', status: 'skipped', reason: 'permission' },
        { at: 2, downloadId: 2, file: 'b.pdf', status: 'unchanged' },
        { at: 1, downloadId: 1, file: 'a.pdf', status: 'renamed', to: 'Shell.pdf' },
      ],
    });
    await screen.findByText('최근 결과');
    const lines = [...document.querySelectorAll('[data-autofix-line]')].map((line) => line.textContent ?? '');
    expect(lines[0]).toContain('c.pdf — 폴더 권한이 없어 건너뜀');
    expect(lines[1]).toContain('b.pdf — 지은 이름이 지금 이름과 같아 그대로 둠');
    expect(lines[2]).toContain('a.pdf — 바꿈 → Shell.pdf');
    expect(screen.getByText(/되돌리기/)).toBeTruthy();
  });

  it('설정 변경 알림이 겹칠 때 늦은 이전 조회가 최신 설정을 덮지 않는다', async () => {
    const old = Promise.withResolvers<AutoFixState>();
    const initial: AutoFixState = {
      enabled: false,
      downloadFolder: 'papers/논문',
      useCrossref: true,
      external: null,
      log: [],
    };
    const load = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue({ ...initial, enabled: true });
    const { api, push } = fakeApi({}, { load });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = (await toggle()) as HTMLInputElement;
    act(() => {
      push({});
      push({});
    });
    await waitFor(() => expect(box.checked).toBe(true));
    await act(async () => old.resolve(initial));
    expect(box.checked).toBe(true);
  });

  it('이전 설정 조회가 늦게 끝나도 사용자가 켠 자동 보정을 다시 끄지 않는다', async () => {
    const old = Promise.withResolvers<AutoFixState>();
    const initial: AutoFixState = {
      enabled: false,
      downloadFolder: 'papers/논문',
      useCrossref: true,
      external: null,
      log: [],
    };
    const load = vi.fn().mockResolvedValueOnce(initial).mockReturnValueOnce(old.promise);
    const { api, push } = fakeApi({}, { load });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = (await toggle()) as HTMLInputElement;
    act(() => push({}));
    await userEvent.click(box);
    await waitFor(() => expect(box.checked).toBe(true));
    await act(async () => old.resolve(initial));
    expect(box.checked).toBe(true);
  });

  it('이전 설정 조회가 늦게 실패해도 이미 읽은 최신 설정을 오류로 바꾸지 않는다', async () => {
    const old = Promise.withResolvers<AutoFixState>();
    const initial: AutoFixState = {
      enabled: false,
      downloadFolder: 'papers/논문',
      useCrossref: true,
      external: null,
      log: [],
    };
    const load = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue({ ...initial, enabled: true });
    const { api, push } = fakeApi({}, { load });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = (await toggle()) as HTMLInputElement;
    act(() => {
      push({});
      push({});
    });
    await waitFor(() => expect(box.checked).toBe(true));
    await act(async () => old.reject(new Error('old read failed')));
    expect(box.checked).toBe(true);
    expect(screen.queryByText('자동 보정 설정을 읽지 못했습니다.')).toBeNull();
    expect(box.disabled).toBe(false);
  });

  it.each(['success', 'failure'])('저장 요청의 늦은 %s 응답은 뒤에 읽은 설정을 덮지 않는다', async (outcome) => {
    const pending = Promise.withResolvers<void>();
    const { api, push } = fakeApi({}, { save: vi.fn(() => pending.promise) });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = (await toggle()) as HTMLInputElement;
    await userEvent.click(box);
    act(() => push({ enabled: true }));
    await waitFor(() => expect(box.checked).toBe(true));
    await act(async () => {
      if (outcome === 'failure') pending.reject(new Error('old save failed'));
      else pending.resolve();
    });
    expect(box.checked).toBe(true);
    expect(screen.queryByText('저장하지 못했습니다.')).toBeNull();
  });

  it('결과의 이름이나 건너뛴 이유가 빠져도 최근 기록을 표시한다', async () => {
    const { api } = fakeApi({
      log: [
        { at: 2, downloadId: 2, file: 'a.pdf', status: 'renamed' },
        { at: 1, downloadId: 1, file: 'b.pdf', status: 'skipped' },
      ],
    });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    await screen.findByText('최근 결과');
    const lines = [...document.querySelectorAll('[data-autofix-line]')].map((line) => line.textContent ?? '');
    expect(lines[0]).toContain('a.pdf — 바꿈');
    expect(lines[1]).toContain('b.pdf');
  });

  it('저장이 실패하면 알리고, 읽기가 실패하면 그렇게 말한다', async () => {
    const { api } = fakeApi({}, { save: vi.fn(async () => Promise.reject(new Error('x'))) });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    await userEvent.click(await toggle());
    expect(await screen.findByText('저장하지 못했습니다.')).toBeTruthy();
    cleanup();
    render(
      <AutoFixSection
        folder={FOLDER}
        status="persistent"
        api={fakeApi({}, { load: vi.fn(async () => Promise.reject(new Error('x'))) }).api}
      />,
    );
    expect(await screen.findByText('자동 보정 설정을 읽지 못했습니다.')).toBeTruthy();
  });

  it('처음 읽기에 실패해도 이후 설정이 갱신되면 오류가 사라진다', async () => {
    let refresh!: () => void;
    const { api } = fakeApi();
    const normalLoad = api.load;
    api.load = vi.fn().mockRejectedValueOnce(new Error('temporary')).mockImplementation(normalLoad);
    api.watch = vi.fn((listener) => {
      refresh = listener;
      return () => {};
    });
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    expect(await screen.findByText('자동 보정 설정을 읽지 못했습니다.')).toBeTruthy();
    refresh();
    expect(await toggle()).toBeTruthy();
    expect(screen.queryByText('저장하지 못했습니다.')).toBeNull();
  });

  it('이미 표시한 설정을 다시 읽지 못하면 읽기 오류를 알리고 변경을 막는다', async () => {
    const { api, push } = fakeApi();
    const normalLoad = api.load;
    api.load = vi
      .fn()
      .mockImplementationOnce(normalLoad)
      .mockRejectedValueOnce(new Error('storage unavailable'))
      .mockImplementation(normalLoad);
    render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    const box = (await toggle()) as HTMLInputElement;
    act(() => push({}));
    expect(await screen.findByText('자동 보정 설정을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText('저장하지 못했습니다.')).toBeNull();
    expect(box.disabled).toBe(true);
    await userEvent.click(box);
    expect(api.save).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(box.disabled).toBe(false));
    expect(screen.queryByText('자동 보정 설정을 읽지 못했습니다.')).toBeNull();
  });

  it('화면을 닫은 후 늦게 끝난 설정 조회는 반영하지 않는다', async () => {
    const pending = Promise.withResolvers<AutoFixState>();
    const { api } = fakeApi({}, { load: vi.fn(() => pending.promise) });
    const view = render(<AutoFixSection folder={FOLDER} status="persistent" api={api} />);
    view.unmount();
    pending.resolve({ enabled: true, downloadFolder: '논문', useCrossref: false, external: null, log: [] });
    await pending.promise;
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('영어 화면', async () => {
    useUiLanguage('en');
    render(<AutoFixSection folder={FOLDER} status="persistent" api={fakeApi({ downloadFolder: 'papers' }).api} />);
    expect(await screen.findByRole('checkbox')).toBeTruthy();
    expect(document.querySelector('[data-autofix-ready]')?.textContent).toMatch(/papers/);
    expect(document.querySelector('[data-autofix-ready]')?.textContent).not.toMatch(/[가-힣]{3}/);
    useUiLanguage('ko');
  });
});
