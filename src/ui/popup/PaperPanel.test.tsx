// 5.4(PLAN.md 11.6): 팝업의 "AI로 서지 추정". 제목이나 저자가 빌 때만 보이고, 모델을 쓸 수 없으면 숨기지 않고 이유를 보인다.
// 결과는 빈 칸만 채우고 "AI 추정"으로 보이며, 페이지 정보가 있는 논문은 백그라운드에 저장한다.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { DEFAULT_SETTINGS } from '../../core/config/settings';
import type { ActiveTab, PaperInfo, PopupApi } from './api';
import { PaperPanel } from './PaperPanel';
import * as resumeAction from './ResumeAction';

afterEach(cleanup);

const TAB: ActiveTab = {
  id: 22,
  url: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART001',
};
const NO_TITLE: PaperInfo = {
  original: { authors: ['홍길동'], titleMain: '', journalName: '한국고고학보', year: '2023', source: 'KCI' },
  edits: {},
  sources: { authors: 'page', journalName: 'page', year: 'page' },
  pageUrl: TAB.url as string,
  paperKey: 'id:www.kci.go.kr:artiId:ART001',
  academic: true,
};

function fakeApi(overrides: Partial<PopupApi> = {}) {
  return {
    activeTab: vi.fn(async () => TAB),
    paperInfo: vi.fn(async () => structuredClone(NO_TITLE)),
    saveEdits: vi.fn(async () => true),
    llmStatus: vi.fn(async () => ({ available: true })),
    requestPermission: vi.fn(async () => true),
    unlockVault: vi.fn(async () => true),
    estimateBib: vi.fn(async () => ({
      ok: true as const,
      fields: { titleMain: 'AI 제목', authors: ['다른 사람'] },
      provider: 'external' as const,
    })),
    saveEstimate: vi.fn(async () => true),
    learnState: vi.fn(async () => ({ access: 'unsupported' as const, learned: false })),
    learnSite: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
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

describe('논문 내보내기', () => {
  it('논문 정보를 읽는 동안 편집을 막고 탭이 바뀌면 새 정보가 올 때까지 이전 논문을 숨긴다', async () => {
    const first = Promise.withResolvers<PaperInfo>();
    const second = Promise.withResolvers<PaperInfo>();
    const third = Promise.withResolvers<PaperInfo>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const api = fakeApi({
      paperInfo: vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockReturnValueOnce(third.promise),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    expect(screen.queryByLabelText('제목')).toBeNull();
    await act(async () => first.resolve(structuredClone(NO_TITLE)));
    expect(await screen.findByLabelText('제목')).toBeTruthy();
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(screen.queryByLabelText('제목')).toBeNull();
    expect(api.saveEdits).not.toHaveBeenCalled();
    await act(async () =>
      second.resolve({ ...structuredClone(NO_TITLE), pageUrl: nextTab.url!, original: { titleMain: '새 논문' } }),
    );
    expect(await screen.findByDisplayValue('새 논문')).toBeTruthy();
    view.rerender(<PaperPanel {...props} tab={TAB} />);
    expect(screen.queryByLabelText('제목')).toBeNull();
    await act(async () => third.resolve(structuredClone(NO_TITLE)));
    expect(await screen.findByLabelText('제목')).toBeTruthy();
  });
  it('이전 논문의 잠금 상태 확인이 늦게 끝나도 현재 논문에 잠금 창을 열지 않는다', async () => {
    const pending = Promise.withResolvers<{ available: boolean; externalLocked: boolean }>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const llmStatus = vi
      .fn()
      .mockResolvedValueOnce({ available: true })
      .mockResolvedValueOnce({ available: true })
      .mockReturnValueOnce(pending.promise);
    const api = fakeApi({
      llmStatus,
      estimateBib: vi.fn(async () => ({ ok: false as const, reason: 'locked' as const })),
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? structuredClone(NO_TITLE)
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              original: { titleMain: '현재 논문', authors: ['새 저자'] },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    await userEvent.click(button);
    await waitFor(() => expect(llmStatus).toHaveBeenCalledTimes(3));
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(await screen.findByDisplayValue('현재 논문')).toBeTruthy();
    await act(async () => pending.resolve({ available: true, externalLocked: true }));
    expect(screen.queryByLabelText('잠금 암호')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('이전 논문의 AI 추정 저장이 늦게 끝나도 현재 논문에 완료 알림을 표시하지 않는다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const api = fakeApi({
      saveEstimate: vi.fn(() => pending.promise),
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? structuredClone(NO_TITLE)
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              original: { titleMain: '현재 논문', authors: ['새 저자'] },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    await userEvent.click(button);
    await waitFor(() => expect(api.saveEstimate).toHaveBeenCalledOnce());
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(await screen.findByDisplayValue('현재 논문')).toBeTruthy();
    await act(async () => pending.resolve(true));
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('현재 논문');
    expect(screen.queryByText('AI가 추정한 값을 빈 칸에 채웠습니다. 맞는지 확인해 주세요.')).toBeNull();
  });

  it('원래 제목이 없는 논문도 직접 입력한 제목을 저장한다', async () => {
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { authors: ['홍길동'], source: 'KCI' },
      }),
    });
    renderPaper(api);
    const title = (await screen.findByLabelText('제목')) as HTMLInputElement;
    expect(title.value).toBe('');
    await userEvent.type(title, '직접 입력한 제목');
    await waitFor(() =>
      expect(api.saveEdits).toHaveBeenLastCalledWith(expect.objectContaining({ pageUrl: TAB.url, title: undefined }), {
        titleMain: '직접 입력한 제목',
      }),
    );
  });

  it('탭을 바꾼 뒤 이전 논문의 늦은 서지 응답은 현재 화면을 덮어쓰지 않는다', async () => {
    const pending = Promise.withResolvers<PaperInfo>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const api = fakeApi({
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? pending.promise
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              original: { titleMain: '현재 논문', authors: ['새 저자'] },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    await waitFor(() => expect(api.paperInfo).toHaveBeenCalledWith(TAB));
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(await screen.findByDisplayValue('현재 논문')).toBeTruthy();
    await act(async () =>
      pending.resolve({ ...structuredClone(NO_TITLE), original: { titleMain: '이전 논문', authors: ['옛 저자'] } }),
    );
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('현재 논문');
    expect((screen.getByLabelText('저자') as HTMLInputElement).value).toBe('새 저자');
    expect(api.saveEdits).not.toHaveBeenCalled();
  });

  it('사용자가 수정한 제목을 되돌리면 원래 제목과 저장된 수정값을 복구한다', async () => {
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '원래 제목' },
        edits: { titleMain: '수정한 제목', year: '2024' },
      }),
    });
    renderPaper(api);
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('수정한 제목'));
    await userEvent.click(screen.getByRole('button', { name: '제목 원래 값으로' }));
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('원래 제목');
    await waitFor(() =>
      expect(api.saveEdits).toHaveBeenLastCalledWith(expect.objectContaining({ pageUrl: TAB.url }), { year: '2024' }),
    );
    expect(screen.queryByRole('button', { name: '제목 원래 값으로' })).toBeNull();
  });

  it('BibTeX 파일 저장에 성공하면 파일 형식과 저장 완료를 알린다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '.bib 저장' }));
    expect(api.saveTextFile).toHaveBeenCalledWith(expect.stringMatching(/\.bib$/), expect.stringContaining('@'));
    expect(await screen.findByText('.bib 저장함')).toBeTruthy();
  });

  it('화면에 보이는 다운로드 이름을 그대로 복사하고 성공을 알린다', async () => {
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '백제 고고학 연구' },
      }),
    });
    renderPaper(api);
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('백제 고고학 연구'));
    const output = screen.getByLabelText('다운로드 이름') as HTMLTextAreaElement;
    const copyButton = within(output.closest('.output-field') as HTMLElement).getByRole('button', { name: '복사' });
    await userEvent.click(copyButton);
    expect(api.copyText).toHaveBeenCalledExactlyOnceWith(output.value);
    expect(await screen.findByText('이름 복사함')).toBeTruthy();
  });
  it('수정값 읽기가 실패하면 편집을 막고 다시 읽기에 성공한 뒤 원래 값을 보여 준다', async () => {
    const api = fakeApi({
      paperInfo: vi
        .fn()
        .mockResolvedValueOnce({ ...structuredClone(NO_TITLE), readError: true })
        .mockResolvedValueOnce({
          ...structuredClone(NO_TITLE),
          edits: { titleMain: '보존된 수정 제목' },
        }),
    });
    renderPaper(api);
    expect((await screen.findByRole('alert')).textContent).toContain('저장된 수정값을 읽지 못했습니다');
    expect(screen.queryByLabelText('제목')).toBeNull();
    expect(api.saveEdits).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByDisplayValue('보존된 수정 제목')).toBeTruthy();
    expect(api.saveEdits).not.toHaveBeenCalled();
  });
  it('논문 정보 요청이 실패해도 재시도할 수 있고 저장된 수정값을 덮지 않는다', async () => {
    const api = fakeApi({
      paperInfo: vi
        .fn()
        .mockRejectedValueOnce(new Error('connection lost'))
        .mockResolvedValueOnce({
          ...structuredClone(NO_TITLE),
          edits: { titleMain: '보존된 수정 제목' },
        }),
    });
    renderPaper(api);
    expect((await screen.findByRole('alert')).textContent).toContain('논문 정보를 읽지 못했습니다');
    expect(screen.queryByLabelText('제목')).toBeNull();
    expect(api.saveEdits).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByDisplayValue('보존된 수정 제목')).toBeTruthy();
    expect(api.saveEdits).not.toHaveBeenCalled();
  });
  it('이전 탭의 조회가 늦게 실패해도 현재 논문의 화면을 가리지 않는다', async () => {
    const pending = Promise.withResolvers<PaperInfo>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const api = fakeApi({
      paperInfo: vi
        .fn()
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({
          ...structuredClone(NO_TITLE),
          pageUrl: nextTab.url,
          original: { titleMain: '현재 논문' },
        }),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(await screen.findByDisplayValue('현재 논문')).toBeTruthy();
    await act(async () => pending.reject(new Error('old request failed')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByDisplayValue('현재 논문')).toBeTruthy();
  });
  it('서지 저장 중 이어진 수정은 마지막 값만 순서대로 저장한다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const saveEdits = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    const api = fakeApi({ saveEdits });
    renderPaper(api);
    const title = await screen.findByLabelText('제목');
    fireEvent.change(title, { target: { value: '첫 제목' } });
    fireEvent.change(title, { target: { value: '중간 제목' } });
    fireEvent.change(title, { target: { value: '마지막 제목' } });
    expect(saveEdits).toHaveBeenCalledOnce();
    expect(saveEdits).toHaveBeenNthCalledWith(1, expect.anything(), { titleMain: '첫 제목' });
    await act(async () => pending.resolve(true));
    await waitFor(() => expect(saveEdits).toHaveBeenCalledTimes(2));
    expect(saveEdits).toHaveBeenNthCalledWith(2, expect.anything(), { titleMain: '마지막 제목' });
    expect((title as HTMLInputElement).value).toBe('마지막 제목');
  });

  it('앞선 저장이 실패해도 마지막 수정은 계속 저장한다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const saveEdits = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    renderPaper(fakeApi({ saveEdits }));
    const title = await screen.findByLabelText('제목');
    fireEvent.change(title, { target: { value: '첫 제목' } });
    fireEvent.change(title, { target: { value: '최종 제목' } });
    await act(async () => pending.resolve(false));
    expect(await screen.findByText('고친 값을 저장하지 못했습니다')).toBeTruthy();
    await waitFor(() => expect(saveEdits).toHaveBeenCalledTimes(2));
    expect(saveEdits).toHaveBeenLastCalledWith(expect.anything(), { titleMain: '최종 제목' });
    expect((title as HTMLInputElement).value).toBe('최종 제목');
  });

  it('저장 요청이 예외로 실패해도 대기 중인 수정은 저장한다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const saveEdits = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    renderPaper(fakeApi({ saveEdits }));
    const title = await screen.findByLabelText('제목');
    fireEvent.change(title, { target: { value: '첫 제목' } });
    fireEvent.change(title, { target: { value: '최종 제목' } });
    await act(async () => pending.reject(new Error('storage failed')));
    expect(await screen.findByText('고친 값을 저장하지 못했습니다')).toBeTruthy();
    await waitFor(() => expect(saveEdits).toHaveBeenCalledTimes(2));
    expect(saveEdits).toHaveBeenLastCalledWith(expect.anything(), { titleMain: '최종 제목' });
  });

  it('첫 논문 저장 중 다른 논문을 고쳐도 각 논문의 수정은 해당 논문에 저장한다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const pending = Promise.withResolvers<boolean>();
    const saveEdits = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    const api = fakeApi({
      saveEdits,
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? structuredClone(NO_TITLE)
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              paperKey: 'second',
              original: { ...NO_TITLE.original, titleMain: '두 번째 논문' },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    fireEvent.change(await screen.findByLabelText('제목'), { target: { value: '첫 논문 수정' } });
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '두 번째 논문 수정' } });
    await act(async () => pending.resolve(true));
    await waitFor(() => expect(saveEdits).toHaveBeenCalledTimes(2));
    expect(saveEdits).toHaveBeenNthCalledWith(1, expect.objectContaining({ pageUrl: TAB.url }), {
      titleMain: '첫 논문 수정',
    });
    expect(saveEdits).toHaveBeenNthCalledWith(2, expect.objectContaining({ pageUrl: nextTab.url }), {
      titleMain: '두 번째 논문 수정',
    });
  });

  it('세 논문의 수정이 대기하면 논문별 마지막 값만 각각 순서대로 저장한다', async () => {
    const tabs: ActiveTab[] = [
      TAB,
      { id: 23, url: 'https://www.kci.go.kr/detail/second' },
      { id: 24, url: 'https://www.kci.go.kr/detail/third' },
    ];
    const pending = Promise.withResolvers<boolean>();
    const saveEdits = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(true);
    const api = fakeApi({
      saveEdits,
      paperInfo: vi.fn(async (tab) => ({
        ...structuredClone(NO_TITLE),
        pageUrl: tab.url!,
        paperKey: `paper-${tab.id}`,
        original: { ...NO_TITLE.original, titleMain: `원래 제목 ${tab.id}` },
      })),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={tabs[0]!} />);
    for (const [index, tab] of tabs.entries()) {
      if (index) view.rerender(<PaperPanel {...props} tab={tab} />);
      await waitFor(() =>
        expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe(`원래 제목 ${tab.id}`),
      );
      fireEvent.change(screen.getByLabelText('제목'), { target: { value: `수정 ${tab.id}` } });
      if (index === 1) fireEvent.change(screen.getByLabelText('제목'), { target: { value: `최종 수정 ${tab.id}` } });
    }
    expect(saveEdits).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(false));
    await waitFor(() => expect(saveEdits).toHaveBeenCalledTimes(3));
    expect(saveEdits).toHaveBeenNthCalledWith(2, expect.objectContaining({ pageUrl: tabs[1]!.url }), {
      titleMain: '최종 수정 23',
    });
    expect(saveEdits).toHaveBeenNthCalledWith(3, expect.objectContaining({ pageUrl: tabs[2]!.url }), {
      titleMain: '수정 24',
    });
  });
  it('RIS와 BibTeX를 복사하고 파일 저장 실패를 알린다', async () => {
    const api = fakeApi({ copyText: vi.fn(async () => false), saveTextFile: vi.fn(async () => false) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'RIS 복사' }));
    expect(api.copyText).toHaveBeenCalledWith(expect.stringContaining('TY  -'));
    expect(await screen.findByText('복사하지 못했습니다')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '.bib 저장' }));
    expect(api.saveTextFile).toHaveBeenCalledWith(expect.stringMatching(/\.bib$/), expect.stringContaining('@'));
    expect(await screen.findByText('저장하지 못했습니다')).toBeTruthy();
  });

  it('PDF 뷰어에서 이름을 붙여 직접 저장하고 결과를 알린다', async () => {
    const viewer = { id: 45, url: 'https://www.riss.kr/original.pdf' };
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '백제 고고학 연구' },
        pdfViewer: viewer,
      }),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '이 이름으로 PDF 받기' }));
    expect(api.saveViewerPdf).toHaveBeenCalledWith(viewer, expect.any(String));
    expect(await screen.findByText('PDF 다운로드를 시작했습니다.')).toBeTruthy();
  });

  it('PDF 받기 클릭이 겹쳐도 다운로드를 한 번만 시작한다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const viewer = { id: 45, url: 'https://www.riss.kr/original.pdf' };
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '백제 고고학 연구' },
        pdfViewer: viewer,
      }),
      saveViewerPdf: vi.fn(() => pending.promise),
    });
    renderPaper(api);
    const button = await screen.findByRole('button', { name: '이 이름으로 PDF 받기' });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(api.saveViewerPdf).toHaveBeenCalledOnce();
    expect(button).toHaveProperty('disabled', true);
    await act(async () => pending.resolve(true));
    expect(await screen.findByText('PDF 다운로드를 시작했습니다.')).toBeTruthy();
    expect(button).toHaveProperty('disabled', false);
  });

  it('PDF 다운로드 대기 중 탭이 바뀌면 이전 다운로드 결과를 새 논문에 알리지 않는다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const viewer = { id: 45, url: 'https://www.riss.kr/original.pdf' };
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const api = fakeApi({
      paperInfo: async (tab) => ({
        ...structuredClone(NO_TITLE),
        pageUrl: tab.url!,
        original: { ...NO_TITLE.original, titleMain: tab.id === TAB.id ? '이전 논문' : '현재 논문' },
        ...(tab.id === TAB.id ? { pdfViewer: viewer } : {}),
      }),
      saveViewerPdf: vi.fn(() => pending.promise),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: '이 이름으로 PDF 받기' }));
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    await screen.findByDisplayValue('현재 논문');
    await act(async () => pending.resolve(true));
    expect(screen.queryByText('PDF 다운로드를 시작했습니다.')).toBeNull();
  });

  it.each(['sync', 'async'] as const)('PDF 다운로드가 %s 예외로 실패해도 알리고 다시 받을 수 있다', async (mode) => {
    const viewer = { id: 45, url: 'https://www.riss.kr/original.pdf' };
    const saveViewerPdf = vi.fn().mockResolvedValue(true);
    if (mode === 'sync')
      saveViewerPdf.mockImplementationOnce(() => {
        throw new Error('download unavailable');
      });
    else saveViewerPdf.mockRejectedValueOnce(new Error('download unavailable'));
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '백제 고고학 연구' },
        pdfViewer: viewer,
      }),
      saveViewerPdf,
    });
    renderPaper(api);
    const button = await screen.findByRole('button', { name: '이 이름으로 PDF 받기' });
    await userEvent.click(button);
    expect(await screen.findByText('저장하지 못했습니다')).toBeTruthy();
    expect(button).not.toHaveProperty('disabled', true);
    await userEvent.click(button);
    expect(await screen.findByText('PDF 다운로드를 시작했습니다.')).toBeTruthy();
    expect(api.saveViewerPdf).toHaveBeenCalledTimes(2);
  });

  it('복사와 내보내기가 예외로 실패하면 실패를 알린다', async () => {
    const api = fakeApi({
      copyText: vi.fn().mockRejectedValue(new Error('clipboard unavailable')),
      saveTextFile: vi.fn().mockRejectedValue(new Error('download unavailable')),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'RIS 복사' }));
    expect(await screen.findByText('복사하지 못했습니다')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '.bib 저장' }));
    expect(await screen.findByText('저장하지 못했습니다')).toBeTruthy();
  });
});

describe('AI로 서지 추정(5.4)', () => {
  it('새 논문을 읽는 동안 이전 논문의 잠금 창을 닫고 분석하지 않는다', async () => {
    const pending = Promise.withResolvers<PaperInfo>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const api = fakeApi({
      llmStatus: vi.fn(async () => ({ available: true, externalLocked: true, preferExternal: true })),
      paperInfo: vi.fn((tab) => (tab.id === TAB.id ? Promise.resolve(structuredClone(NO_TITLE)) : pending.promise)),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    await userEvent.click(button);
    expect(await screen.findByLabelText('잠금 암호')).toBeTruthy();
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.estimateBib).not.toHaveBeenCalled();
    await act(async () =>
      pending.resolve({ ...structuredClone(NO_TITLE), pageUrl: nextTab.url!, original: { titleMain: '새 논문' } }),
    );
    expect(await screen.findByDisplayValue('새 논문')).toBeTruthy();
  });
  it('논문 정보를 다시 읽는 중에 이전 내장 AI 결과가 도착하면 적용하지 않는다', async () => {
    const pending = Promise.withResolvers<PaperInfo>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    let receive: (result: { ok: true; fields: { titleMain: string }; provider: 'builtin' }) => void = () => {};
    const resumed = vi.spyOn(resumeAction, 'useResumedResult').mockImplementation((kind, _tab, _enabled, apply) => {
      if (kind === 'estimate') receive = apply as typeof receive;
    });
    try {
      const api = fakeApi({
        paperInfo: vi.fn((tab) => (tab.id === TAB.id ? Promise.resolve(structuredClone(NO_TITLE)) : pending.promise)),
      });
      const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
      const view = render(<PaperPanel {...props} tab={TAB} />);
      expect(await screen.findByLabelText('제목')).toBeTruthy();
      view.rerender(<PaperPanel {...props} tab={nextTab} />);
      expect(screen.queryByLabelText('제목')).toBeNull();
      act(() => receive({ ok: true, fields: { titleMain: '이전 AI 제목' }, provider: 'builtin' }));
      expect(api.saveEstimate).not.toHaveBeenCalled();
      await act(async () =>
        pending.resolve({ ...structuredClone(NO_TITLE), pageUrl: nextTab.url!, original: { titleMain: '새 논문' } }),
      );
      expect(await screen.findByDisplayValue('새 논문')).toBeTruthy();
    } finally {
      resumed.mockRestore();
    }
  });
  it('이전 논문의 AI 상태 응답은 다른 논문을 거쳐 돌아왔을 때 재사용하지 않는다', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['llmStatus']>>>();
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const llmStatus = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue({ available: true });
    const api = fakeApi({
      llmStatus,
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? structuredClone(NO_TITLE)
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              original: { titleMain: '두 번째', authors: ['저자'] },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    await waitFor(() => expect(llmStatus).toHaveBeenCalledOnce());
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    expect(await screen.findByDisplayValue('두 번째')).toBeTruthy();
    await act(async () => pending.resolve({ available: false, reason: 'not-configured' }));
    view.rerender(<PaperPanel {...props} tab={TAB} />);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    expect(llmStatus).toHaveBeenCalledTimes(2);
  });
  it('AI 추정 요청이 예외로 실패하면 알리고 다시 추정할 수 있다', async () => {
    const api = fakeApi();
    vi.mocked(api.estimateBib).mockRejectedValueOnce(new Error('worker unavailable'));
    renderPaper(api);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await userEvent.click(button);
    expect(await screen.findByText(/AI 모델이 오류를 냈습니다/)).toBeTruthy();
    expect(api.saveEstimate).not.toHaveBeenCalled();
    expect(button).not.toHaveProperty('disabled', true);
    await userEvent.click(button);
    expect(await screen.findByDisplayValue('AI 제목')).toBeTruthy();
  });

  it('다른 논문으로 전환한 뒤 이전 논문의 늦은 AI 응답을 현재 화면에 적용하지 않는다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['estimateBib']>>>();
    const api = fakeApi({
      estimateBib: vi.fn(() => pending.promise),
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? structuredClone(NO_TITLE)
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              original: { ...NO_TITLE.original, titleMain: '두 번째 논문' },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
    await act(async () => pending.resolve({ ok: true, fields: { titleMain: '첫 번째 AI 제목' }, provider: 'builtin' }));
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문');
    expect(api.saveEstimate).not.toHaveBeenCalled();
  });
  it('AI 응답을 기다리는 동안 사용자가 입력한 제목은 응답 후에도 유지한다', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['estimateBib']>>>();
    const api = fakeApi({ estimateBib: vi.fn(() => pending.promise) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    const title = screen.getByLabelText('제목') as HTMLInputElement;
    fireEvent.change(title, { target: { value: '사용자가 고친 제목' } });
    await act(async () => pending.resolve({ ok: true, fields: { titleMain: 'AI 제목' }, provider: 'builtin' }));
    expect(title.value).toBe('사용자가 고친 제목');
    expect((screen.getByLabelText('다운로드 이름') as HTMLTextAreaElement).value).toContain('사용자가 고친 제목');
    expect(api.saveEdits).toHaveBeenCalledWith(expect.anything(), { titleMain: '사용자가 고친 제목' });
  });

  it.each(['failure', 'exception'])('AI 추정 저장이 %s이면 화면의 값은 남기고 저장 실패를 알린다', async (failure) => {
    const saveEstimate =
      failure === 'failure' ? vi.fn().mockResolvedValue(false) : vi.fn().mockRejectedValue(new Error('storage'));
    const api = fakeApi({ saveEstimate });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    expect(
      await screen.findByText('추정값을 화면에 채웠지만 저장하지 못했습니다. 값을 확인하고 다시 입력해 주세요.'),
    ).toBeTruthy();
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('AI 제목');
    expect(screen.queryByText('AI가 추정한 값을 빈 칸에 채웠습니다. 맞는지 확인해 주세요.')).toBeNull();
  });

  it('추정 저장을 기다리다 다른 논문으로 이동하면 이전 결과의 안내를 새 논문에 표시하지 않는다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const pending = Promise.withResolvers<boolean>();
    const api = fakeApi({
      saveEstimate: vi.fn(() => pending.promise),
      paperInfo: vi.fn(async (tab) => ({
        ...structuredClone(NO_TITLE),
        pageUrl: tab.url!,
        original: { ...NO_TITLE.original, titleMain: tab.id === TAB.id ? '' : '두 번째 논문' },
      })),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    await waitFor(() => expect(api.saveEstimate).toHaveBeenCalledOnce());
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
    await act(async () => pending.resolve(false));
    expect(screen.queryByText(/추정값을 화면에 채웠지만 저장하지 못했습니다/)).toBeNull();
    expect(screen.queryByText('AI가 추정한 값을 빈 칸에 채웠습니다. 맞는지 확인해 주세요.')).toBeNull();
  });
  it('추정 시작 뒤 보관소가 잠기면 다시 잠금 해제를 제안하고 취소할 수 있다', async () => {
    const llmStatus = vi
      .fn()
      .mockResolvedValueOnce({ available: true })
      .mockResolvedValueOnce({ available: true })
      .mockResolvedValue({ available: true, externalLocked: true, preferExternal: true });
    const api = fakeApi({
      llmStatus,
      estimateBib: vi.fn(async () => ({ ok: false as const, reason: 'locked' as const })),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    expect(await screen.findByLabelText('잠금 암호')).toBeTruthy();
    expect(api.estimateBib).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByLabelText('잠금 암호')).toBeNull();
    expect(api.saveEstimate).not.toHaveBeenCalled();
  });

  it.each(['locked', 'no-permission'] as const)(
    '추정의 %s 응답 뒤 상태를 읽는 사이 논문이 바뀌면 이전 안내를 표시하지 않는다',
    async (reason) => {
      const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
      const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['llmStatus']>>>();
      const llmStatus = vi
        .fn()
        .mockResolvedValueOnce({ available: true })
        .mockResolvedValueOnce({ available: true })
        .mockReturnValue(pending.promise);
      const api = fakeApi({
        llmStatus,
        estimateBib: vi.fn(async () => ({ ok: false as const, reason })),
        paperInfo: vi.fn(async (tab) =>
          tab.id === TAB.id
            ? structuredClone(NO_TITLE)
            : {
                ...structuredClone(NO_TITLE),
                pageUrl: nextTab.url!,
                original: { authors: ['저자'], titleMain: '두 번째 논문' },
              },
        ),
      });
      const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
      const view = render(<PaperPanel {...props} tab={TAB} />);
      await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
      await waitFor(() => expect(llmStatus).toHaveBeenCalledTimes(3));
      view.rerender(<PaperPanel {...props} tab={nextTab} />);
      await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
      await act(async () => pending.resolve({ available: false, externalLocked: true }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByLabelText('잠금 암호')).toBeNull();
      expect(api.estimateBib).toHaveBeenCalledOnce();
      expect(api.saveEstimate).not.toHaveBeenCalled();
    },
  );
  it('내장 모델 작업이 재개되면 사용자 수정을 보존하고 추정을 중복 저장하지 않는다', async () => {
    const api = fakeApi({
      paperInfo: async () => ({ ...structuredClone(NO_TITLE), edits: { titleMain: '사용자가 고친 제목' } }),
    });
    renderPaper(api);
    await screen.findByDisplayValue('사용자가 고친 제목');
    const key = `builtinResult:estimate:${TAB.id}`;
    await act(async () => {
      await browser.storage.session.set({
        [key]: {
          url: TAB.url,
          at: Date.now(),
          result: { ok: true, fields: { titleMain: '내장 모델 제목' }, provider: 'builtin' },
        },
      });
    });
    expect(await screen.findByText('AI가 추정한 값을 빈 칸에 채웠습니다. 맞는지 확인해 주세요.')).toBeTruthy();
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('사용자가 고친 제목');
    expect(api.saveEstimate).not.toHaveBeenCalled();
    await waitFor(async () => expect((await browser.storage.session.get(key))[key]).toBeUndefined());
  });
  it('페이지 글을 읽지 못하면 안내하고 추정값을 저장하지 않는다', async () => {
    const api = fakeApi({ estimateBib: vi.fn(async () => ({ ok: false as const, reason: 'no-text' as const })) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    expect(await screen.findByText('이 페이지의 글을 읽을 수 없습니다.')).toBeTruthy();
    expect(api.saveEstimate).not.toHaveBeenCalled();
  });

  it('모델이 기존 값만 돌려주면 저장하지 않고 빈 칸이 없다고 안내한다', async () => {
    const api = fakeApi({
      estimateBib: vi.fn(async () => ({
        ok: true as const,
        fields: { authors: ['홍길동'] },
        provider: 'builtin' as const,
      })),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    expect(await screen.findByText('AI가 채울 수 있는 빈 칸을 찾지 못했습니다.')).toBeTruthy();
    expect(api.saveEstimate).not.toHaveBeenCalled();
  });
  it.each([
    ['auth-failed', '만료되거나 폐기'],
    ['connection-failed', '서버 주소와 포트'],
  ] as const)('%s 시 AI 설정 링크와 안내를 유지하고 다음 추정에서 지운다', async (reason, hint) => {
    const api = fakeApi();
    vi.mocked(api.estimateBib).mockResolvedValueOnce({ ok: false, reason });
    renderPaper(api);
    const estimate = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await userEvent.click(estimate);
    expect((await screen.findByRole('alert')).textContent).toContain(hint);
    expect(screen.getByRole('link', { name: 'AI 설정 열기' }).getAttribute('href')).toBe('options.html#ai');
    expect(api.estimateBib).toHaveBeenCalledTimes(1);
    await userEvent.click(estimate);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it.each([true, false])('권한 요청을 거절하면 중단하고 허용하면 외부 추정을 이어간다 (잠김 %s)', async (locked) => {
    const origin = 'https://api.openai.com';
    let granted = false;
    const api = fakeApi({
      llmStatus: async () => ({
        available: false,
        externalLocked: locked,
        missingOrigin: granted ? undefined : origin,
      }),
    });
    vi.mocked(api.requestPermission)
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async () => {
        granted = true;
        return true;
      });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    const button = await screen.findByRole('button', { name: '접근 허용하고 계속' });
    expect(screen.queryByLabelText('잠금 암호')).toBeNull();
    await userEvent.click(button);
    await screen.findByRole('alert');
    expect(api.requestPermission).toHaveBeenCalledWith(origin);
    expect(api.unlockVault).not.toHaveBeenCalled();
    expect(api.estimateBib).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('잠금 암호')).toBeNull();
    await userEvent.click(button);
    if (locked) {
      expect(api.estimateBib).not.toHaveBeenCalled();
      await userEvent.type(await screen.findByLabelText('잠금 암호'), 'password{Enter}');
    }
    await waitFor(() => expect(api.estimateBib).toHaveBeenCalledWith(TAB, 'external'));
    expect(api.unlockVault).toHaveBeenCalledTimes(locked ? 1 : 0);
  });

  it.each(['permission', 'unlock'] as const)(
    '%s 응답을 기다리는 동안 논문이 바뀌면 이전 논문 분석을 시작하지 않는다',
    async (stage) => {
      const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
      const pending = Promise.withResolvers<boolean>();
      const api = fakeApi({
        paperInfo: vi.fn(async (tab) =>
          tab.id === TAB.id
            ? structuredClone(NO_TITLE)
            : {
                ...structuredClone(NO_TITLE),
                pageUrl: nextTab.url!,
                original: { ...NO_TITLE.original, titleMain: '두 번째 논문' },
              },
        ),
        llmStatus: async () => ({
          available: false,
          externalLocked: stage === 'unlock',
          ...(stage === 'permission' ? { missingOrigin: 'https://api.openai.com' } : {}),
        }),
        ...(stage === 'permission'
          ? { requestPermission: vi.fn(() => pending.promise) }
          : { unlockVault: vi.fn(() => pending.promise) }),
      });
      const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
      const view = render(<PaperPanel {...props} tab={TAB} />);
      await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
      if (stage === 'permission') {
        await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
      } else {
        await userEvent.type(await screen.findByLabelText('잠금 암호'), 'password{Enter}');
      }
      view.rerender(<PaperPanel {...props} tab={nextTab} />);
      await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
      await act(async () => pending.resolve(true));
      expect(api.estimateBib).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('잠금 암호')).toBeNull();
      expect(screen.queryByRole('button', { name: '접근 허용하고 계속' })).toBeNull();
    },
  );

  it('AI 상태 확인을 기다리는 동안 논문이 바뀌면 이전 논문 분석을 시작하지 않는다', async () => {
    const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
    const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['llmStatus']>>>();
    const llmStatus = vi
      .fn()
      .mockResolvedValueOnce({ available: true })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ available: true });
    const api = fakeApi({
      llmStatus,
      paperInfo: vi.fn(async (tab) =>
        tab.id === TAB.id
          ? structuredClone(NO_TITLE)
          : {
              ...structuredClone(NO_TITLE),
              pageUrl: nextTab.url!,
              original: { authors: ['저자'], titleMain: '두 번째 논문' },
            },
      ),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<PaperPanel {...props} tab={TAB} />);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    await userEvent.click(button);
    await waitFor(() => expect(llmStatus).toHaveBeenCalledTimes(2));
    view.rerender(<PaperPanel {...props} tab={nextTab} />);
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
    await act(async () => pending.resolve({ available: true }));
    expect(api.estimateBib).not.toHaveBeenCalled();
    expect(api.saveEstimate).not.toHaveBeenCalled();
  });

  it.each(['permission', 'unlock-success', 'unlock-failure'] as const)(
    '%s 후 AI 상태 확인 중 논문이 바뀌면 이전 흐름을 이어가지 않는다',
    async (stage) => {
      const nextTab: ActiveTab = { id: 23, url: 'https://www.kci.go.kr/detail/second' };
      const pending = Promise.withResolvers<Awaited<ReturnType<PopupApi['llmStatus']>>>();
      const locked = stage !== 'permission';
      const initial = {
        available: false,
        externalLocked: locked,
        ...(locked ? {} : { missingOrigin: 'https://api.openai.com' }),
      };
      const llmStatus = vi
        .fn()
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(initial)
        .mockReturnValue(pending.promise);
      const api = fakeApi({
        llmStatus,
        unlockVault: vi.fn(async () => stage !== 'unlock-failure'),
        paperInfo: vi.fn(async (tab) =>
          tab.id === TAB.id
            ? structuredClone(NO_TITLE)
            : {
                ...structuredClone(NO_TITLE),
                pageUrl: nextTab.url!,
                original: { authors: ['저자'], titleMain: '두 번째 논문' },
              },
        ),
      });
      const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
      const view = render(<PaperPanel {...props} tab={TAB} />);
      await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
      if (locked) await userEvent.type(await screen.findByLabelText('잠금 암호'), 'password{Enter}');
      else await userEvent.click(await screen.findByRole('button', { name: '접근 허용하고 계속' }));
      await waitFor(() => expect(llmStatus).toHaveBeenCalledTimes(3));
      view.rerender(<PaperPanel {...props} tab={nextTab} />);
      await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('두 번째 논문'));
      await act(async () => pending.resolve({ available: true }));
      expect(api.estimateBib).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByLabelText('잠금 암호')).toBeNull();
    },
  );

  it('외부 우선이면 잠금 해제 전에는 보내지 않고 내장 모델로 계속할 수 있다', async () => {
    const api = fakeApi({ llmStatus: async () => ({ available: true, externalLocked: true, preferExternal: true }) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    expect(api.estimateBib).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: '내장 모델로 계속' }));
    expect(api.unlockVault).not.toHaveBeenCalled();
    expect(api.estimateBib).toHaveBeenCalledWith(TAB, 'builtin');
  });

  it('잠금 해제 양식의 암호 입력을 찾지 못하면 빈 암호를 보내지 않는다', async () => {
    const api = fakeApi({ llmStatus: async () => ({ available: true, externalLocked: true, preferExternal: true }) });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    const input = (await screen.findByLabelText('잠금 암호')) as HTMLInputElement;
    const form = input.form!;
    input.removeAttribute('name');
    fireEvent.submit(form);
    expect(api.unlockVault).not.toHaveBeenCalled();
    expect(api.estimateBib).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '잠금 풀고 외부 AI 사용' })).not.toHaveProperty('disabled', true);
  });

  it('암호 확인 중 Enter를 다시 보내도 잠금 해제 요청은 한 번만 한다', async () => {
    const pending = Promise.withResolvers<boolean>();
    const api = fakeApi({
      llmStatus: async () => ({ available: true, externalLocked: true, preferExternal: true }),
      unlockVault: vi.fn(() => pending.promise),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    const input = (await screen.findByLabelText('잠금 암호')) as HTMLInputElement;
    await userEvent.type(input, 'password{Enter}');
    expect(api.unlockVault).toHaveBeenCalledOnce();
    fireEvent.submit(input.form!);
    expect(api.unlockVault).toHaveBeenCalledOnce();
    expect(api.estimateBib).not.toHaveBeenCalled();
    await act(async () => pending.resolve(false));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('외부 AI 접근 대화상자를 닫으면 권한 요청과 분석을 하지 않는다', async () => {
    const api = fakeApi({
      llmStatus: async () => ({ available: false, missingOrigin: 'https://api.openai.com' }),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.requestPermission).not.toHaveBeenCalled();
    expect(api.estimateBib).not.toHaveBeenCalled();
  });

  it('외부 재시도에서 암호 오류 뒤 재입력하고 한 번만 전송한다', async () => {
    const api = fakeApi({
      llmStatus: async () => ({ available: true, externalLocked: true }),
      paperInfo: async () => ({
        ...NO_TITLE,
        original: { ...NO_TITLE.original, titleMain: '내장 제목' },
        sources: { ...NO_TITLE.sources, titleMain: 'llm' },
        estimateProvider: 'builtin',
      }),
      unlockVault: async (password) => password === 'correct',
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '외부 모델로 다시 시도' }));
    const input = (await screen.findByLabelText('잠금 암호')) as HTMLInputElement;
    await userEvent.type(input, 'wrong{Enter}');
    await screen.findByRole('alert');
    expect(input.value).toBe('');
    expect(api.estimateBib).not.toHaveBeenCalled();
    await userEvent.type(input, 'correct{Enter}');
    await waitFor(() => expect(api.estimateBib).toHaveBeenCalledWith(TAB, 'external'));
    expect(api.estimateBib).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('잠금 암호')).toBeNull();
  });

  it('외부 재시도 요청 직후 보관소가 잠기면 잠금 해제를 제안하고 다시 시도한다', async () => {
    const llmStatus = vi
      .fn()
      .mockResolvedValueOnce({ available: true, externalAvailable: true })
      .mockResolvedValueOnce({ available: true, externalAvailable: true })
      .mockResolvedValue({ available: true, externalLocked: true, externalAvailable: true });
    const estimateBib = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, reason: 'locked' })
      .mockResolvedValue({ ok: true, fields: { titleMain: '외부 제목' }, provider: 'external' });
    const api = fakeApi({
      llmStatus,
      estimateBib,
      paperInfo: async () => ({
        ...NO_TITLE,
        original: { ...NO_TITLE.original, titleMain: '내장 제목' },
        sources: { ...NO_TITLE.sources, titleMain: 'llm' },
        estimateProvider: 'builtin',
      }),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '외부 모델로 다시 시도' }));
    expect(await screen.findByLabelText('잠금 암호')).toBeTruthy();
    expect(estimateBib).toHaveBeenCalledExactlyOnceWith(TAB, 'external');
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'password{Enter}');
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('외부 제목'));
    expect(estimateBib).toHaveBeenCalledTimes(2);
  });

  it('제목이 비면 단추가 보이고, 누르면 빈 칸만 채워 "AI 추정"으로 보이며 백그라운드에 저장한다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('AI 제목'));
    expect((screen.getByLabelText('저자') as HTMLInputElement).value).toBe('홍길동');
    const titleRow = screen.getByLabelText('제목').parentElement as HTMLElement;
    expect(within(titleRow).getByText('AI 추정')).toBeTruthy();
    expect(api.saveEstimate).toHaveBeenCalledWith(
      expect.objectContaining({ paperKey: NO_TITLE.paperKey }),
      { titleMain: 'AI 제목', authors: ['다른 사람'] },
      'external',
    );
    expect(screen.getByText('AI가 추정한 값을 빈 칸에 채웠습니다. 맞는지 확인해 주세요.')).toBeTruthy();
    expect((screen.getByLabelText('다운로드 이름') as HTMLTextAreaElement).value).toContain('AI 제목');
  });

  it('제목·저자가 다 있으면 단추가 없다(모델 상태도 묻지 않는다)', async () => {
    const api = fakeApi({
      paperInfo: vi.fn(async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '페이지 제목' },
      })),
    });
    renderPaper(api);
    await screen.findByDisplayValue('페이지 제목');
    expect(screen.queryByRole('button', { name: 'AI로 서지 추정' })).toBeNull();
    expect(api.llmStatus).not.toHaveBeenCalled();
  });

  it('모델 상태에 실패 이유가 없어도 기본 안내를 보이고 추정을 막는다', async () => {
    const api = fakeApi({ llmStatus: async () => ({ available: false }) });
    renderPaper(api);
    expect(await screen.findByText('쓸 수 있는 AI 모델이 없습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'AI로 서지 추정' })).toHaveProperty('disabled', true);
    expect(api.estimateBib).not.toHaveBeenCalled();
  });

  it('모델을 쓸 수 없으면 단추는 비활성이고 이유를 보인다(숨기지 않는다)', async () => {
    const api = fakeApi({ llmStatus: vi.fn(async () => ({ available: false, reason: 'needs-download' as const })) });
    renderPaper(api);
    const button = await screen.findByRole('button', { name: 'AI로 서지 추정' });
    // 상태를 확인하는 동안에도 비활성이므로, 확인이 끝난 안내가 뜬 뒤 버튼을 검사한다.
    expect(await screen.findByText('내장 AI 모델을 먼저 내려받아야 합니다(설정의 AI 탭).')).toBeTruthy();
    expect(screen.getByRole('link', { name: '내장 모델 다운로드 설정 열기' }).getAttribute('href')).toBe(
      'options.html#ai',
    );
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it('추정이 실패하면 이유를 보이고 아무것도 바꾸지 않는다', async () => {
    const api = fakeApi({
      estimateBib: vi.fn(async () => ({ ok: false as const, reason: 'unsupported-language' as const })),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: 'AI로 서지 추정' }));
    expect(await screen.findByText(/이 기기의 내장 AI 모델이 입력 언어를 지원하지 않습니다/)).toBeTruthy();
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('');
    expect(api.saveEstimate).not.toHaveBeenCalled();
  });

  it('5.11: 내장 모델이 만든 AI 추정이 있고 외부 모델을 쓸 수 있으면 "외부 모델로 다시 시도" — AI 추정 칸만 바꾸고 외부로 저장', async () => {
    const BUILTIN: PaperInfo = {
      ...NO_TITLE,
      original: { ...NO_TITLE.original, titleMain: '내장 모델 제목' },
      sources: { ...NO_TITLE.sources, titleMain: 'llm' },
      estimateProvider: 'builtin',
    };
    const api = fakeApi({
      paperInfo: vi.fn(async () => structuredClone(BUILTIN)),
      llmStatus: vi.fn(async () => ({ available: true, externalAvailable: true })),
      estimateBib: vi.fn(async () => ({
        ok: true as const,
        fields: { titleMain: '외부 모델 제목', authors: ['다른 사람'] },
        provider: 'external' as const,
      })),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '외부 모델로 다시 시도' }));
    expect(api.estimateBib).toHaveBeenCalledWith(TAB, 'external');
    await waitFor(() => expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('외부 모델 제목'));
    // 페이지에서 읽은 저자는 그대로(AI 추정 칸만 바꾼다)
    expect((screen.getByLabelText('저자') as HTMLInputElement).value).toBe('홍길동');
    expect(api.saveEstimate).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'external');
    expect(screen.queryByRole('button', { name: '외부 모델로 다시 시도' })).toBeNull();
  });

  it('외부 재시도는 내장 모델이 추정한 저자를 바꾸고 페이지 제목은 유지한다', async () => {
    const api = fakeApi({
      paperInfo: async () => ({
        ...structuredClone(NO_TITLE),
        original: { ...NO_TITLE.original, titleMain: '페이지 제목', authors: ['내장 추정 저자'] },
        sources: { ...NO_TITLE.sources, titleMain: 'page', authors: 'llm' },
        estimateProvider: 'builtin' as const,
      }),
      llmStatus: async () => ({ available: true, externalAvailable: true }),
      estimateBib: async () => ({
        ok: true as const,
        fields: { titleMain: '외부 제목', authors: ['외부 추정 저자'] },
        provider: 'external' as const,
      }),
    });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '외부 모델로 다시 시도' }));
    await waitFor(() => expect((screen.getByLabelText('저자') as HTMLInputElement).value).toBe('외부 추정 저자'));
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('페이지 제목');
    expect(api.saveEstimate).toHaveBeenCalledOnce();
  });

  it('5.11: 외부 모델을 쓸 수 없거나 외부 모델이 만든 추정이면 단추가 없다', async () => {
    const BUILTIN: PaperInfo = {
      ...NO_TITLE,
      original: { ...NO_TITLE.original, titleMain: '내장 모델 제목' },
      sources: { ...NO_TITLE.sources, titleMain: 'llm' },
      estimateProvider: 'builtin',
    };
    renderPaper(fakeApi({ paperInfo: vi.fn(async () => structuredClone(BUILTIN)) }));
    await screen.findByLabelText('제목');
    expect(screen.queryByRole('button', { name: '외부 모델로 다시 시도' })).toBeNull();
    cleanup();
    renderPaper(
      fakeApi({
        paperInfo: vi.fn(async () => ({ ...structuredClone(BUILTIN), estimateProvider: 'external' as const })),
        llmStatus: vi.fn(async () => ({ available: true, externalAvailable: true })),
      }),
    );
    await screen.findByLabelText('제목');
    expect(screen.queryByRole('button', { name: '외부 모델로 다시 시도' })).toBeNull();
  });
});
