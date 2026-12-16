// 5.5(PLAN.md 11.6의 2): 팝업의 "AI로 추출 규칙 만들기". 등록·허용 사이트에서만, 이 페이지에서 읽은 값을 보이고 사용자가 저장해야 쓴다.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { DEFAULT_SETTINGS } from '../../core/config/settings';
import type { ActiveTab, PaperInfo, PopupApi } from './api';
import { PaperPanel } from './PaperPanel';
import { LearnSite } from './LearnSite';
import { t } from '../i18n';

afterEach(cleanup);

const TAB: ActiveTab = { id: 22, url: 'https://journal.hanbit.example.org/article/view?id=90551' };
const EMPTY: PaperInfo = {
  original: { authors: [], titleMain: '' },
  edits: {},
  sources: {},
  pageUrl: TAB.url as string,
  academic: false,
};
const ADAPTER = {
  fields: { title: [{ selector: 'h2.paper-heading' }] },
  labels: { 간행물: 'containerTitle' as const },
};

function fakeApi(overrides: Partial<PopupApi> = {}) {
  return {
    activeTab: vi.fn(async () => TAB),
    paperInfo: vi.fn(async () => structuredClone(EMPTY)),
    saveEdits: vi.fn(async () => true),
    llmStatus: vi.fn(async () => ({ available: true })),
    requestPermission: vi.fn(async () => true),
    unlockVault: vi.fn(async () => true),
    estimateBib: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
    saveEstimate: vi.fn(async () => true),
    learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: false })),
    learnSite: vi.fn(async () => ({
      ok: true as const,
      adapter: ADAPTER,
      preview: { title: '고려 시대 사찰 기와의 편년 연구', containerTitle: '한빛사학' },
    })),
    saveLearned: vi.fn(async () => true),
    reportInfo: vi.fn(async () => null),
    copyText: vi.fn(async () => true),
    saveViewerPdf: vi.fn(async () => true),
    saveTextFile: vi.fn(async () => true),
    openOptions: vi.fn(),
    ...overrides,
  } as PopupApi & Record<string, ReturnType<typeof vi.fn>>;
}

const renderPaper = (api: PopupApi) =>
  render(<PaperPanel api={api} tab={TAB} settings={DEFAULT_SETTINGS} onSettingsChange={vi.fn()} userPresets={[]} />);

describe('AI로 추출 규칙 만들기(5.5)', () => {
  it('사이트 설정을 읽지 못하면 허용 안내 대신 오류를 보이고 복구 뒤 기존 규칙을 표시한다', async () => {
    const learnState = vi
      .fn()
      .mockResolvedValueOnce({ access: 'unsupported', learned: false, siteReadError: true })
      .mockResolvedValue({ access: 'learnable', learned: true });
    const api = fakeApi({ learnState });
    render(<LearnSite api={api} tab={TAB} missing onChanged={vi.fn()} showStatus={vi.fn()} />);
    expect(await screen.findByText('사이트 설정을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByText('먼저 사이트 탭에서 이 사이트를 허용하세요.')).toBeNull();
    expect(api.saveLearned).not.toHaveBeenCalled();
    expect(api.learnSite).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByRole('button', { name: '추출 규칙 삭제' })).toBeTruthy();
  });

  it('탭 주소와 번호가 없는 경우 규칙 생성이나 모델 호출을 제공하지 않는다', async () => {
    const api = fakeApi({ learnState: vi.fn(async () => ({ access: 'unsupported' as const, learned: false })) });
    render(<LearnSite api={api} tab={{}} missing onChanged={vi.fn()} showStatus={vi.fn()} />);
    await waitFor(() => expect(api.learnState).toHaveBeenCalledWith({}));
    expect(screen.queryByRole('button', { name: 'AI로 추출 규칙 만들기' })).toBeNull();
    expect(api.llmStatus).not.toHaveBeenCalled();
    expect(api.learnSite).not.toHaveBeenCalled();
  });

  it('저장된 규칙을 읽지 못하면 생성과 저장을 막고 다시 읽은 뒤 기존 규칙을 표시한다', async () => {
    const learnState = vi
      .fn()
      .mockResolvedValueOnce({ access: 'learnable', learned: false, readError: true })
      .mockResolvedValue({ access: 'learnable', learned: true });
    const api = fakeApi({ learnState });
    render(<LearnSite api={api} tab={TAB} missing onChanged={vi.fn()} showStatus={vi.fn()} />);
    expect(await screen.findByText('저장된 추출 규칙을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AI로 추출 규칙 만들기' })).toBeNull();
    expect(api.saveLearned).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByRole('button', { name: '추출 규칙 삭제' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '추출 규칙 다시 만들기' })).toBeTruthy();
  });

  it('사이트 전환 뒤 이전 페이지의 늦은 추출 규칙을 표시하거나 저장하지 않는다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://other.example.org/article' };
    const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['learnSite']>>>();
    const api = fakeApi({ learnSite: vi.fn(() => pending.promise) });
    const props = { api, missing: true, onChanged: vi.fn(), showStatus: vi.fn() };
    const view = render(<LearnSite {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    view.rerender(<LearnSite {...props} tab={nextTab} />);
    await waitFor(() => expect(api.learnState).toHaveBeenCalledWith(nextTab));
    await act(async () => pending.resolve({ ok: true, adapter: ADAPTER, preview: { title: '이전 페이지 제목' } }));
    expect(screen.queryByText('이전 페이지 제목')).toBeNull();
    expect(screen.queryByRole('button', { name: '추출 규칙 저장' })).toBeNull();
    expect(api.saveLearned).not.toHaveBeenCalled();
  });

  it('추출 규칙 요청이 예외로 실패해도 다시 시도할 수 있다', async () => {
    const api = fakeApi();
    vi.mocked(api.learnSite).mockRejectedValueOnce(new Error('worker unavailable'));
    const showStatus = vi.fn();
    render(<LearnSite api={api} tab={TAB} missing onChanged={vi.fn()} showStatus={showStatus} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    expect(showStatus).toHaveBeenCalledWith(t('llm.reason.error'));
    await userEvent.click(screen.getByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    expect(await screen.findByText('고려 시대 사찰 기와의 편년 연구')).toBeTruthy();
    expect(api.saveLearned).not.toHaveBeenCalled();
  });

  it('규칙 저장 중 사이트를 전환하면 이전 결과가 새 사이트 상태를 바꾸지 않는다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://other.example.org/article' };
    const pending = Promise.withResolvers<boolean>();
    const api = fakeApi({ saveLearned: vi.fn(() => pending.promise) });
    const onChanged = vi.fn();
    const showStatus = vi.fn();
    const props = { api, missing: true, onChanged, showStatus };
    const view = render(<LearnSite {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 저장' }));
    expect(api.saveLearned).toHaveBeenCalledWith(TAB, ADAPTER);
    view.rerender(<LearnSite {...props} tab={nextTab} />);
    await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' });
    await act(async () => pending.resolve(true));
    expect(onChanged).not.toHaveBeenCalled();
    expect(showStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '추출 규칙 삭제' })).toBeNull();
  });

  it('이전 사이트의 저장이 늦게 끝나도 새 사이트의 저장 중복 방어를 유지한다', async () => {
    const first = Promise.withResolvers<boolean>();
    const second = Promise.withResolvers<boolean>();
    const nextTab: ActiveTab = { id: 23, url: 'https://other.example.org/article' };
    const saveLearned = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const api = fakeApi({ saveLearned });
    const onChanged = vi.fn();
    const props = { api, missing: true, onChanged, showStatus: vi.fn() };
    const view = render(<LearnSite {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 저장' }));
    view.rerender(<LearnSite {...props} tab={nextTab} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    const save = await screen.findByRole('button', { name: '추출 규칙 저장' });
    await userEvent.click(save);
    expect(saveLearned).toHaveBeenCalledTimes(2);
    await act(async () => first.resolve(true));
    expect(save).toHaveProperty('disabled', true);
    fireEvent.click(save);
    expect(saveLearned).toHaveBeenCalledTimes(2);
    expect(onChanged).not.toHaveBeenCalled();
    await act(async () => second.resolve(true));
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('추출 규칙 저장 중에는 중복 저장이나 취소를 할 수 없다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const api = fakeApi({ saveLearned: vi.fn(() => pending.promise) });
    const onChanged = vi.fn();
    render(<LearnSite api={api} tab={TAB} missing onChanged={onChanged} showStatus={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    const save = await screen.findByRole('button', { name: '추출 규칙 저장' });
    await userEvent.click(save);
    expect(save).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '취소' })).toHaveProperty('disabled', true);
    await userEvent.click(save);
    expect(api.saveLearned).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(true));
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('동시에 이어진 저장 클릭은 한 번만 처리한다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const api = fakeApi({ saveLearned: vi.fn(() => pending.promise) });
    const onChanged = vi.fn();
    render(<LearnSite api={api} tab={TAB} missing onChanged={onChanged} showStatus={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    const save = await screen.findByRole('button', { name: '추출 규칙 저장' });
    act(() => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    expect(api.saveLearned).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(true));
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('학습하면 이 페이지에서 읽은 값을 보이고, 저장하면 규칙을 저장하고 페이지 정보를 다시 읽는다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    expect(await screen.findByText('이 규칙으로 이 페이지에서 읽은 값')).toBeTruthy();
    expect(screen.getByText('고려 시대 사찰 기와의 편년 연구')).toBeTruthy();
    expect(screen.getByText('한빛사학')).toBeTruthy();
    expect(api.saveLearned).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '추출 규칙 저장' }));
    expect(api.saveLearned).toHaveBeenCalledWith(TAB, ADAPTER);
    expect(await screen.findByText('추출 규칙을 저장했습니다.')).toBeTruthy();
    await waitFor(() => expect(api.paperInfo).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: '추출 규칙 다시 만들기' })).toBeTruthy();
  });

  it('취소하면 저장하지 않는다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    await userEvent.click(await screen.findByRole('button', { name: '취소' }));
    expect(api.saveLearned).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'AI로 추출 규칙 만들기' })).toBeTruthy();
  });

  it('허용하지 않은 사이트는 먼저 허용하라고 안내하고 모델을 부르지 않는다', async () => {
    const api = fakeApi({ learnState: vi.fn(async () => ({ access: 'not-allowed' as const, learned: false })) });
    renderPaper(api);
    expect(await screen.findByText('먼저 사이트 탭에서 이 사이트를 허용하세요.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AI로 추출 규칙 만들기' })).toBeNull();
    expect(api.learnSite).not.toHaveBeenCalled();
  });

  it('학습한 사이트는 규칙을 지울 수 있다', async () => {
    const api = fakeApi({ learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: true })) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 삭제' }));
    expect(api.saveLearned).toHaveBeenCalledWith(TAB, null);
    expect(await screen.findByText('추출 규칙을 삭제했습니다.')).toBeTruthy();
  });

  it('규칙 저장에 실패하면 미리보기를 보존하고 다시 저장할 수 있다', async () => {
    const saveLearned = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const api = fakeApi({ saveLearned });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 저장' }));
    expect(await screen.findByText('추출 규칙을 저장하지 못했습니다.')).toBeTruthy();
    expect(screen.getByText('고려 시대 사찰 기와의 편년 연구')).toBeTruthy();
    expect(api.paperInfo).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: '추출 규칙 저장' }));
    expect(await screen.findByText('추출 규칙을 저장했습니다.')).toBeTruthy();
    expect(saveLearned).toHaveBeenCalledTimes(2);
  });

  it('규칙 삭제에 실패하면 기존 규칙을 유지한다', async () => {
    const api = fakeApi({
      learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: true })),
      saveLearned: vi.fn(async () => false),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 삭제' }));
    expect(await screen.findByText('추출 규칙을 저장하지 못했습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '추출 규칙 삭제' })).toBeTruthy();
    expect(api.paperInfo).toHaveBeenCalledTimes(1);
  });

  it('규칙 삭제 중 저장소 오류가 나면 기존 규칙을 유지하고 실패를 알린다', async () => {
    const api = fakeApi({
      learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: true })),
      saveLearned: vi.fn().mockRejectedValue(new Error('storage unavailable')),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 삭제' }));
    expect(await screen.findByText('추출 규칙을 저장하지 못했습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '추출 규칙 삭제' })).toBeTruthy();
    expect(api.paperInfo).toHaveBeenCalledTimes(1);
  });

  it('규칙 삭제 중 사이트를 전환하면 이전 사이트의 결과를 새 사이트에 표시하지 않는다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://other.example.org/article' };
    const pending = Promise.withResolvers<boolean>();
    const api = fakeApi({
      learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: true })),
      saveLearned: vi.fn(() => pending.promise),
    });
    const onChanged = vi.fn();
    const showStatus = vi.fn();
    const props = { api, missing: true, onChanged, showStatus };
    const view = render(<LearnSite {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: '추출 규칙 삭제' }));
    view.rerender(<LearnSite {...props} tab={nextTab} />);
    await waitFor(() => expect(api.learnState).toHaveBeenCalledWith(nextTab));
    await act(async () => pending.resolve(true));
    expect(showStatus).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '추출 규칙 삭제' })).toBeTruthy();
  });

  it.each([
    ['no-outline', '이 페이지를 읽을 수 없습니다. 페이지를 새로 고친 뒤 다시 해 보세요.'],
    ['stale', '페이지가 바뀌었습니다. 다시 해 보세요.'],
    ['invalid', '제목이나 저자가 놓인 자리를 찾지 못했습니다. 논문 상세 페이지에서 해 보세요.'],
  ] as const)('학습 실패 이유가 %s이면 해당 안내를 표시한다', async (reason, message) => {
    const api = fakeApi({ learnSite: vi.fn(async () => ({ ok: false as const, reason })) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(api.saveLearned).not.toHaveBeenCalled();
  });

  it('모델 실행 실패는 공통 안내로 표시한다', async () => {
    const api = fakeApi({ learnSite: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    expect(await screen.findByText(t('llm.reason.error'))).toBeTruthy();
  });

  it('정보가 채워진 비허용 사이트에는 허용 안내를 보이지 않는다', async () => {
    const api = fakeApi({ learnState: vi.fn(async () => ({ access: 'not-allowed' as const, learned: false })) });
    const view = render(<LearnSite api={api} tab={TAB} missing={false} onChanged={vi.fn()} showStatus={vi.fn()} />);
    await waitFor(() => expect(api.learnState).toHaveBeenCalled());
    expect(view.container.textContent).toBe('');
    expect(api.llmStatus).not.toHaveBeenCalled();
  });

  it('모델 사용 불가 이유가 없으면 설정 안내를 표시한다', async () => {
    const api = fakeApi({ llmStatus: vi.fn(async () => ({ available: false })) });
    render(<LearnSite api={api} tab={TAB} missing={false} onChanged={vi.fn()} showStatus={vi.fn()} />);
    expect(await screen.findByText(t('llm.reason.notConfigured'))).toBeTruthy();
  });

  it('다운로드 후 돌아온 학습 결과도 확인 후에만 저장한다', async () => {
    const key = `builtinResult:learn:${TAB.id}`;
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<LearnSite api={api} tab={TAB} missing onChanged={onChanged} showStatus={vi.fn()} />);
    await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' });
    await browser.storage.session.set({
      [key]: {
        url: TAB.url,
        at: Date.now(),
        result: { ok: true, adapter: ADAPTER, preview: { title: '돌아온 제목' } },
      },
    });
    expect(await screen.findByText('돌아온 제목')).toBeTruthy();
    expect(api.saveLearned).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '추출 규칙 저장' }));
    expect(api.saveLearned).toHaveBeenCalledWith(TAB, ADAPTER);
    expect(onChanged).toHaveBeenCalledOnce();
    await waitFor(async () => expect((await browser.storage.session.get(key))[key]).toBeUndefined());
  });

  it('찾지 못하면 이유를 보이고, 모델을 쓸 수 없으면 단추는 비활성이고 이유를 보인다', async () => {
    const api = fakeApi({ learnSite: vi.fn(async () => ({ ok: false as const, reason: 'nothing-found' as const })) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' }));
    expect(
      await screen.findByText('제목이나 저자가 놓인 자리를 찾지 못했습니다. 논문 상세 페이지에서 해 보세요.'),
    ).toBeTruthy();
    cleanup();
    const off = fakeApi({ llmStatus: vi.fn(async () => ({ available: false, reason: 'needs-download' as const })) });
    renderPaper(off);
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'AI로 추출 규칙 만들기' }) as HTMLButtonElement).disabled).toBe(true),
    );
  });
});

it.each(['취소', '추출 규칙 저장'])('자동 제안은 대화상자에서 사용자가 결정한다 (%s)', async (choice) => {
  const api = fakeApi();
  await browser.storage.session.set({
    ['builtinResult:learn:' + TAB.id]: {
      url: TAB.url,
      at: Date.now(),
      result: { automatic: true, ok: true, adapter: ADAPTER, preview: { title: '제안된 제목' } },
    },
  });
  render(<LearnSite api={api} tab={TAB} missing onChanged={vi.fn()} showStatus={vi.fn()} />);
  expect((await screen.findByRole('dialog', { name: '이 사이트의 추출 규칙을 저장할까요?' })).textContent).toContain(
    '제안된 제목',
  );
  expect(api.saveLearned).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: choice }));
  expect(api.saveLearned).toHaveBeenCalledTimes(choice === '취소' ? 0 : 1);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('자동 제안 저장이 실패하면 대화상자를 유지하고 다시 저장할 수 있다', async () => {
  const api = fakeApi({ saveLearned: vi.fn().mockRejectedValueOnce(new Error('storage')).mockResolvedValueOnce(true) });
  const onChanged = vi.fn();
  await browser.storage.session.set({
    ['builtinResult:learn:' + TAB.id]: {
      url: TAB.url,
      at: Date.now(),
      result: { automatic: true, ok: true, adapter: ADAPTER, preview: { title: '제안된 제목' } },
    },
  });
  render(<LearnSite api={api} tab={TAB} missing onChanged={onChanged} showStatus={vi.fn()} />);
  await screen.findByRole('dialog');
  await userEvent.click(screen.getByRole('button', { name: '추출 규칙 저장' }));
  expect((await screen.findByRole('alert')).textContent).toContain('추출 규칙을 저장하지 못했습니다.');
  expect(screen.getByText('제안된 제목')).toBeTruthy();
  expect(onChanged).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: '추출 규칙 저장' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(onChanged).toHaveBeenCalledOnce();
});

it('이미 저장된 규칙이 있으면 늦게 도착한 자동 제안을 무시한다', async () => {
  const api = fakeApi({ learnState: vi.fn(async () => ({ access: 'learnable' as const, learned: true })) });
  render(<LearnSite api={api} tab={TAB} missing onChanged={vi.fn()} showStatus={vi.fn()} />);
  await screen.findByRole('button', { name: '추출 규칙 삭제' });
  await browser.storage.session.set({
    ['builtinResult:learn:' + TAB.id]: {
      url: TAB.url,
      at: Date.now(),
      result: { automatic: true, ok: true, adapter: ADAPTER, preview: { title: '오래된 제안' } },
    },
  });
  await waitFor(async () =>
    expect(
      (await browser.storage.session.get('builtinResult:learn:' + TAB.id))['builtinResult:learn:' + TAB.id],
    ).toBeUndefined(),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.saveLearned).not.toHaveBeenCalled();
});

it('자동 제안의 늦은 모델 상태는 전환한 탭의 사용 불가 상태를 덮지 않는다', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['llmStatus']>>>();
  const llmStatus = vi
    .fn()
    .mockResolvedValueOnce({ available: true })
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ available: false, reason: 'not-configured' });
  const api = fakeApi({ llmStatus });
  const props = { api, missing: true, onChanged: vi.fn(), showStatus: vi.fn() };
  const view = render(<LearnSite {...props} tab={TAB} />);
  await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' });
  await browser.storage.session.set({
    ['builtinResult:learn:' + TAB.id]: {
      url: TAB.url,
      at: Date.now(),
      result: { automatic: true, ok: true, adapter: ADAPTER, preview: { title: '이전 탭의 제안' } },
    },
  });
  await screen.findByRole('dialog');
  await waitFor(() => expect(llmStatus).toHaveBeenCalledTimes(2));
  view.rerender(<LearnSite {...props} tab={{ id: 23, url: 'https://example.org/new' }} />);
  const button = await screen.findByRole('button', { name: 'AI로 추출 규칙 만들기' });
  await waitFor(() => expect(button).toHaveProperty('disabled', true));
  await act(async () => pending.resolve({ available: true }));
  expect(button).toHaveProperty('disabled', true);
  expect(screen.queryByText('이전 탭의 제안')).toBeNull();
  expect(api.saveLearned).not.toHaveBeenCalled();
});

it('자동 제안 대화상자를 닫으면 저장하지 않는다', async () => {
  const api = fakeApi();
  await browser.storage.session.set({
    ['builtinResult:learn:' + TAB.id]: {
      url: TAB.url,
      at: Date.now(),
      result: { automatic: true, ok: true, adapter: ADAPTER, preview: { title: '제안된 제목' } },
    },
  });
  render(<LearnSite api={api} tab={TAB} missing onChanged={vi.fn()} showStatus={vi.fn()} />);
  fireEvent(await screen.findByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.saveLearned).not.toHaveBeenCalled();
});

it('탭이 바뀐 뒤 도착한 이전 사이트의 상태는 무시한다', async () => {
  const old = Promise.withResolvers<{ access: 'learnable'; learned: boolean }>();
  const api = fakeApi({
    learnState: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue({ access: 'not-allowed', learned: false }),
  });
  const props = { api, missing: true, onChanged: vi.fn(), showStatus: vi.fn() };
  const view = render(<LearnSite {...props} tab={TAB} />);
  view.rerender(<LearnSite {...props} tab={{ id: 23, url: 'https://example.org/new' }} />);
  expect(await screen.findByText('먼저 사이트 탭에서 이 사이트를 허용하세요.')).toBeTruthy();
  await act(async () => old.resolve({ access: 'learnable', learned: false }));
  expect(screen.getByText('먼저 사이트 탭에서 이 사이트를 허용하세요.')).toBeTruthy();
  expect(api.llmStatus).not.toHaveBeenCalled();
});
