// 6.2(PLAN.md 12.4·12.1 결과): 옵션의 "폴더 정리" 탭. 선택 창·권한 요청은 클릭에서 바로(기다리는 것 없이),
// 상태별 문구(없음·지속·이번 세션·다시 허용·쓸 수 없음), 연결 끊기, 취소는 조용히, 영어 화면.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FolderAccess, FolderHandle, StoredFolder } from '../../core/library/folder-store';
import type { StartupAccess } from '../../core/library/startup-access';
import { LibraryPanel } from './LibraryPanel';
import type { LibraryApi, PickResult } from './library-api';
import { useUiLanguage } from '../../../tests/helpers/fake-i18n';

afterEach(cleanup);

const HANDLE = { kind: 'directory', name: '논문' } as unknown as FolderHandle;
const FOLDER: StoredFolder = { handle: HANDLE, name: '논문', pickedAt: 1000 };

function fakeApi(
  initial: { folder?: StoredFolder | null; access?: FolderAccess; startup?: StartupAccess | null } = {},
  overrides: Partial<LibraryApi> = {},
) {
  let folder = initial.folder ?? null;
  let access: FolderAccess = initial.access ?? 'granted';
  const api = {
    load: vi.fn(async () => folder),
    access: vi.fn(async () => access),
    startup: vi.fn(async () => initial.startup ?? null),
    pick: vi.fn(async (): Promise<PickResult> => {
      folder = { ...FOLDER, pickedAt: 2000 };
      access = 'granted';
      return { ok: true, folder };
    }),
    request: vi.fn(async (): Promise<FolderAccess> => {
      access = 'granted';
      return 'granted';
    }),
    clear: vi.fn(async () => {
      folder = null;
    }),
    ...overrides,
  } satisfies LibraryApi;
  return api;
}

describe('폴더 정리 탭(6.2)', () => {
  it('첫 조회가 시작되기 전에 화면을 닫으면 폴더를 읽지 않는다', async () => {
    const stop = vi.fn();
    const api = fakeApi({}, { watchStartup: () => stop });
    const view = render(<LibraryPanel api={api} />);
    view.unmount();
    await act(async () => {});
    expect(api.load).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('연결된 폴더 조회가 실패하면 빈 폴더로 오인하지 않고 다시 읽는다', async () => {
    const api = fakeApi({ folder: FOLDER, access: 'error' });
    const original = api.load;
    api.load = vi.fn().mockRejectedValueOnce(new Error('database unavailable')).mockImplementation(original);
    render(<LibraryPanel api={api} />);
    expect(await screen.findByText('연결된 폴더를 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText('아직 고른 폴더가 없습니다.')).toBeNull();
    expect(screen.queryByRole('button', { name: '폴더 고르기' })).toBeNull();
    expect(api.pick).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText(/논문 — 이 폴더를 쓸 수 없습니다/)).toBeTruthy();
  });

  it('워커가 뒤늦게 기록한 지속 권한을 새로고침 없이 반영하고 구독을 해제한다', async () => {
    let notify!: () => void;
    const stop = vi.fn();
    const initial: { folder: StoredFolder; startup: StartupAccess | null } = { folder: FOLDER, startup: null };
    const api = fakeApi(initial, {
      watchStartup: (listen) => {
        notify = listen;
        return stop;
      },
    });
    const view = render(<LibraryPanel api={api} />);
    expect(await screen.findByText('논문 — 지금은 쓸 수 있습니다.')).toBeTruthy();
    initial.startup = { pickedAt: FOLDER.pickedAt, access: 'granted', at: 1001 };
    await act(async () => notify());
    expect(await screen.findByText('논문 — 브라우저를 다시 열어도 권한이 유지됩니다.')).toBeTruthy();
    view.unmount();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('이전 조회가 늦게 끝나도 새로 연결된 폴더 상태를 덮지 않는다', async () => {
    const old = Promise.withResolvers<StoredFolder | null>();
    let notify!: () => void;
    const api = fakeApi(
      { folder: FOLDER },
      {
        load: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(FOLDER),
        watchStartup: (listener) => {
          notify = listener;
          return () => {};
        },
      },
    );
    render(<LibraryPanel api={api} />);
    await act(async () => notify());
    expect(await screen.findByText('논문 — 지금은 쓸 수 있습니다.')).toBeTruthy();
    await act(async () => old.resolve(null));
    expect(screen.getByText('논문 — 지금은 쓸 수 있습니다.')).toBeTruthy();
    expect(screen.queryByText('아직 고른 폴더가 없습니다.')).toBeNull();
  });

  it('이전 조회의 지연된 실패가 최신 폴더 상태를 오류로 바꾸지 않는다', async () => {
    const old = Promise.withResolvers<StoredFolder | null>();
    let notify!: () => void;
    const api = fakeApi(
      { folder: FOLDER, access: 'error' },
      {
        load: vi.fn().mockResolvedValueOnce(FOLDER).mockReturnValueOnce(old.promise).mockResolvedValue(FOLDER),
        watchStartup: (listener) => {
          notify = listener;
          return () => {};
        },
      },
    );
    render(<LibraryPanel api={api} />);
    await screen.findByText(/논문 — 이 폴더를 쓸 수 없습니다/);
    await act(async () => notify());
    await act(async () => notify());
    await waitFor(() => expect(api.load).toHaveBeenCalledTimes(3));
    await act(async () => old.reject(new Error('늦은 조회 실패')));
    expect(screen.getByText(/논문 — 이 폴더를 쓸 수 없습니다/)).toBeTruthy();
    expect(screen.queryByText('연결된 폴더를 읽지 못했습니다.')).toBeNull();
  });

  it('이전 조회의 지연된 성공이 최신 조회 오류를 지우지 않는다', async () => {
    const old = Promise.withResolvers<StoredFolder | null>();
    let notify!: () => void;
    const api = fakeApi(
      { folder: FOLDER, access: 'error' },
      {
        load: vi
          .fn()
          .mockResolvedValueOnce(FOLDER)
          .mockReturnValueOnce(old.promise)
          .mockRejectedValueOnce(new Error('최신 조회 실패'))
          .mockResolvedValue(FOLDER),
        watchStartup: (listener) => {
          notify = listener;
          return () => {};
        },
      },
    );
    render(<LibraryPanel api={api} />);
    await screen.findByText(/논문 — 이 폴더를 쓸 수 없습니다/);
    await act(async () => notify());
    await act(async () => notify());
    expect(await screen.findByText('연결된 폴더를 읽지 못했습니다.')).toBeTruthy();
    await act(async () => old.resolve(FOLDER));
    expect(screen.getByText('연결된 폴더를 읽지 못했습니다.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText(/논문 — 이 폴더를 쓸 수 없습니다/)).toBeTruthy();
  });

  it('고른 폴더가 없으면 안내와 "폴더 고르기", 누르면 선택 창이 클릭에서 바로 열리고 연결된다', async () => {
    const api = fakeApi({}, { pick: vi.fn(() => new Promise<never>(() => {})) });
    render(<LibraryPanel api={api} />);
    expect(await screen.findByText('아직 고른 폴더가 없습니다.')).toBeTruthy();
    expect(screen.getByText(/다운로드·문서·데스크톱·홈 폴더 안에서 하위 폴더/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '폴더 고르기' }));
    expect(api.pick).toHaveBeenCalledTimes(1);
    cleanup();
    const working = fakeApi();
    render(<LibraryPanel api={working} />);
    await userEvent.click(await screen.findByRole('button', { name: '폴더 고르기' }));
    expect(await screen.findByText("'논문' 폴더를 연결했습니다.")).toBeTruthy();
    expect(await screen.findByRole('dialog', { name: '새 다운로드를 ‘논문’에 자동으로 정리할까요?' })).toBeTruthy();
    expect(screen.getByText('논문 — 지금은 쓸 수 있습니다.')).toBeTruthy();
    expect(screen.getByText(/바로 정리할 수 있습니다/)).toBeTruthy();
  });

  it('선택 창을 닫으면(취소) 아무 말도 하지 않고, 지원하지 않거나 실패하면 이유를 보인다', async () => {
    const api = fakeApi({}, { pick: vi.fn(async (): Promise<PickResult> => ({ ok: false, reason: 'aborted' })) });
    render(<LibraryPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '폴더 고르기' }));
    await waitFor(() => expect(api.load).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();
    const unsupported = fakeApi(
      {},
      { pick: vi.fn(async (): Promise<PickResult> => ({ ok: false, reason: 'unsupported' })) },
    );
    render(<LibraryPanel api={unsupported} />);
    await userEvent.click(await screen.findByRole('button', { name: '폴더 고르기' }));
    expect(await screen.findByText('이 브라우저는 폴더 고르기를 지원하지 않습니다.')).toBeTruthy();
  });

  it('폴더 선택이 실패하면 오류를 보여 주고 다시 선택할 수 있다', async () => {
    const api = fakeApi({}, { pick: vi.fn(async (): Promise<PickResult> => ({ ok: false, reason: 'error' })) });
    render(<LibraryPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '폴더 고르기' }));
    expect(await screen.findByText('폴더를 연결하지 못했습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '폴더 고르기' })).not.toHaveProperty('disabled', true);
  });

  it('브라우저 시작 때도 권한이 있던 같은 폴더면 "유지됩니다", 다른 선택의 기록이면 이번 세션으로 본다', async () => {
    render(<LibraryPanel api={fakeApi({ folder: FOLDER, startup: { pickedAt: 1000, access: 'granted', at: 5 } })} />);
    expect(await screen.findByText('논문 — 브라우저를 다시 열어도 권한이 유지됩니다.')).toBeTruthy();
    expect(screen.queryByText(/방문할 때마다 허용/)).toBeNull();
    cleanup();
    render(<LibraryPanel api={fakeApi({ folder: FOLDER, startup: { pickedAt: 999, access: 'granted', at: 5 } })} />);
    expect(await screen.findByText('논문 — 지금은 쓸 수 있습니다.')).toBeTruthy();
  });

  it('권한이 풀렸으면 "권한 다시 허용"(클릭에서 바로 요청)과 "방문할 때마다 허용" 안내', async () => {
    const pending = fakeApi(
      { folder: FOLDER, access: 'prompt' },
      { request: vi.fn(() => new Promise<never>(() => {})) },
    );
    render(<LibraryPanel api={pending} />);
    expect(await screen.findByText('논문 — 권한을 다시 허용해야 합니다.')).toBeTruthy();
    expect(screen.getByText(/방문할 때마다 허용’이 보이면 선택하세요/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '권한 다시 허용' }));
    expect(pending.request).toHaveBeenCalledWith(HANDLE);
    cleanup();
    const api = fakeApi({ folder: FOLDER, access: 'prompt' });
    render(<LibraryPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '권한 다시 허용' }));
    expect(await screen.findByText('권한을 받았습니다.')).toBeTruthy();
    expect(screen.getByText('논문 — 지금은 쓸 수 있습니다.')).toBeTruthy();
    cleanup();
    const refused = fakeApi(
      { folder: FOLDER, access: 'prompt' },
      { request: vi.fn(async (): Promise<FolderAccess> => 'denied') },
    );
    render(<LibraryPanel api={refused} />);
    await userEvent.click(await screen.findByRole('button', { name: '권한 다시 허용' }));
    expect(await screen.findByText('권한을 받지 못했습니다.')).toBeTruthy();
  });

  it('쓸 수 없는 폴더는 다시 고르게 하고, 연결 끊기는 저장한 핸들을 지운다', async () => {
    render(<LibraryPanel api={fakeApi({ folder: FOLDER, access: 'error' })} />);
    expect(await screen.findByText(/논문 — 이 폴더를 쓸 수 없습니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '다른 폴더 고르기' })).toBeTruthy();
    cleanup();
    const api = fakeApi({ folder: FOLDER });
    render(<LibraryPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '연결 끊기' }));
    expect(api.clear).toHaveBeenCalled();
    expect(await screen.findByText('아직 고른 폴더가 없습니다.')).toBeTruthy();
    expect(screen.getByText(/크롬 설정의 사이트 설정에서 지울 수 있습니다/)).toBeTruthy();
  });

  it('연결 해제에 실패하면 성공했다고 안내하지 않고 다시 시도할 수 있다', async () => {
    const api = fakeApi(
      { folder: FOLDER, access: 'error' },
      {
        clear: vi.fn().mockRejectedValueOnce(new Error('database error')).mockResolvedValueOnce(undefined),
      },
    );
    render(<LibraryPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '연결 끊기' }));
    expect(await screen.findByText('폴더 연결을 끊지 못했습니다. 다시 시도해 주세요.')).toBeTruthy();
    expect(screen.queryByText(/연결을 끊었습니다/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '연결 끊기' }));
    expect(await screen.findByText(/연결을 끊었습니다/)).toBeTruthy();
    expect(api.clear).toHaveBeenCalledTimes(2);
  });

  it('영어 화면에 한글이 없다(폴더 이름 제외)', async () => {
    useUiLanguage('en');
    const api = fakeApi({ folder: { ...FOLDER, name: 'Papers' }, access: 'prompt' });
    render(<LibraryPanel api={api} />);
    expect(await screen.findByText('Papers — allow access again.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/[가-힣]/);
    useUiLanguage('ko');
  });
});
