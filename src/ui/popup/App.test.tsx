// 3.10(PLAN.md 9.5): React 팝업. 브라우저 기능은 가짜 PopupApi로, 설정은 WXT fakeBrowser 저장소로 본다.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from 'wxt/utils/storage';
import { DEFAULT_SETTINGS, readSettings, type Settings } from '../../core/config/settings';
import * as migration from '../../core/config/migrate-legacy';
import type { Template } from '../../core/format/template';
import type { ActiveTab, PaperInfo, PopupApi } from './api';
import { App, ensureSettings, resetPopupScroll } from './App';
import { PaperPanel } from './PaperPanel';
import { ReportPanel } from './ReportPanel';
import * as sitePanel from './SitePanel';
import { fieldValueFromText, filenameByteLimit, presetSide, resolvePreset, type ReportMeta } from './format';

afterEach(cleanup);

it('닫힌 팝업의 스크롤 초기화 요청은 안전하게 무시한다', () => {
  expect(() => resetPopupScroll(null)).not.toThrow();
});

const TAB: ActiveTab = { id: 22, url: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1' };

const PAPER: PaperInfo = {
  original: {
    authors: ['홍길동'],
    titleMain: '잘못 읽은 제목',
    journalName: '고구려발해연구',
    volume: '75',
    year: '2023',
    source: 'RISS',
    doi: '10.1234/abc',
  },
  edits: {},
  sources: { authors: 'page', titleMain: 'page', journalName: 'page', volume: 'crossref', year: 'page' },
  pageUrl: TAB.url as string,
  paperKey: 'id:www.riss.kr:control_no:A1|잘못읽은제목',
  academic: true,
};

function fakeApi(overrides: Partial<PopupApi> = {}): PopupApi & { [K in keyof PopupApi]: ReturnType<typeof vi.fn> } {
  return {
    activeTab: vi.fn(async () => TAB),
    paperInfo: vi.fn(async () => structuredClone(PAPER)),
    saveEdits: vi.fn(async () => true),
    llmStatus: vi.fn(async () => ({ available: false, reason: 'not-configured' })),
    requestPermission: vi.fn(async () => true),
    unlockVault: vi.fn(async () => true),
    estimateBib: vi.fn(async () => ({ ok: false, reason: 'not-configured' })),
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
  } as never;
}

function renderPaper(api: PopupApi, settings: Settings = DEFAULT_SETTINGS, userPresets: Template[] = []) {
  const onSettingsChange = vi.fn();
  render(
    <PaperPanel
      api={api}
      tab={TAB}
      settings={settings}
      onSettingsChange={onSettingsChange}
      userPresets={userPresets}
    />,
  );
  return { onSettingsChange };
}

const output = (label: string) => (screen.getByLabelText(label) as HTMLTextAreaElement).value;

describe('논문 화면', () => {
  it('서지와 필드별 출처(사이트·Crossref)를 보이고, 이름·인용문을 만든다', async () => {
    renderPaper(fakeApi());
    const title = (await screen.findByLabelText('제목')) as HTMLInputElement;
    await waitFor(() => expect(title.value).toBe('잘못 읽은 제목'));
    const volumeRow = screen.getByLabelText('권').parentElement as HTMLElement;
    expect(within(volumeRow).getByText('Crossref')).toBeTruthy();
    const titleRow = title.parentElement as HTMLElement;
    expect(within(titleRow).getByText('RISS')).toBeTruthy();
    expect(output('다운로드 이름')).toBe('홍길동, 2023, 「잘못 읽은 제목」, 『고구려발해연구』 제75호.pdf');
    expect(output('인용문')).toContain('「잘못 읽은 제목」');
  });

  it('고친 값은 바로 백그라운드에 보내고(B11) 미리보기·인용문에 쓰며 "직접 고침"으로 표시한다', async () => {
    const api = fakeApi();
    renderPaper(api);
    const title = (await screen.findByLabelText('제목')) as HTMLInputElement;
    await waitFor(() => expect(title.value).toBe('잘못 읽은 제목'));
    await userEvent.clear(title);
    await userEvent.type(title, '고친 제목');
    await waitFor(() =>
      expect(api.saveEdits).toHaveBeenLastCalledWith(
        {
          paperKey: 'id:www.riss.kr:control_no:A1|잘못읽은제목',
          pageUrl: TAB.url,
          doi: '10.1234/abc',
          title: '잘못 읽은 제목',
        },
        { titleMain: '고친 제목' },
      ),
    );
    expect(output('다운로드 이름')).toContain('「고친 제목」');
    expect(output('인용문')).toContain('「고친 제목」');
    expect(within(title.parentElement as HTMLElement).getByText('직접 고침')).toBeTruthy();
  });

  it('사이트가 줄여 보인 값(4.8, 구글 스칼라 "…")은 "일부만"으로 보이고, 파일명에는 잘린 표시가 없으며, 고치면 사라진다', async () => {
    const scholar: PaperInfo = {
      original: {
        authors: ['AW Senna', 'R Evers'],
        titleMain: 'Improved protein structure prediction',
        journalName: 'International journal of',
        year: '2020',
        source: 'unknown',
        language: 'und',
        truncatedFields: ['authors', 'journalName'],
      },
      edits: {},
      sources: { authors: 'page', titleMain: 'page', journalName: 'page', year: 'page' },
      pageUrl: 'https://scholar.google.com/scholar?q=x',
      academic: true,
    };
    const api = fakeApi({ paperInfo: vi.fn(async () => structuredClone(scholar)) });
    renderPaper(api);
    const authors = (await screen.findByLabelText('저자')) as HTMLInputElement;
    await waitFor(() => expect(authors.value).toBe('AW Senna, R Evers'));
    const row = (label: string) => screen.getByLabelText(label).parentElement as HTMLElement;
    expect(within(row('저자')).getByText('일부만')).toBeTruthy();
    expect(within(row('학술지')).getByText('일부만')).toBeTruthy();
    expect(within(row('제목')).queryByText('일부만')).toBeNull();
    expect(output('다운로드 이름')).not.toMatch(/…|\.\.\./);
    await userEvent.type(authors, ', J Jumpe');
    await waitFor(() => expect(within(row('저자')).getByText('직접 고침')).toBeTruthy());
    expect(within(row('저자')).queryByText('일부만')).toBeNull();
    expect(within(row('학술지')).getByText('일부만')).toBeTruthy();
  });

  it('저자는 쉼표로 나눠 보낸다', async () => {
    const api = fakeApi();
    renderPaper(api);
    const authors = (await screen.findByLabelText('저자')) as HTMLInputElement;
    await waitFor(() => expect(authors.value).toBe('홍길동'));
    await userEvent.type(authors, ', 김철수');
    await waitFor(() =>
      expect(api.saveEdits).toHaveBeenLastCalledWith(expect.anything(), { authors: ['홍길동', '김철수'] }),
    );
    expect(authors.value).toBe('홍길동, 김철수');
  });

  it('되돌리기는 고친 값을 지우고(빈 수정을 보낸다) 원래 값과 출처를 되살린다', async () => {
    const api = fakeApi({
      paperInfo: vi.fn(async () => ({
        ...structuredClone(PAPER),
        edits: { titleMain: '예전에 고친 제목' },
        sources: { ...PAPER.sources, titleMain: 'user' as const },
      })),
    });
    renderPaper(api);
    const title = (await screen.findByLabelText('제목')) as HTMLInputElement;
    await waitFor(() => expect(title.value).toBe('예전에 고친 제목'));
    await userEvent.click(screen.getByRole('button', { name: '제목 원래 값으로' }));
    expect(title.value).toBe('잘못 읽은 제목');
    expect(api.saveEdits).toHaveBeenLastCalledWith(expect.anything(), {});
    expect(within(title.parentElement as HTMLElement).getByText('RISS')).toBeTruthy();
  });

  it('학술 페이지가 아니면 안내하고, 직접 적은 값은 보내지 않는다(인용문은 만든다)', async () => {
    const api = fakeApi({
      paperInfo: vi.fn(async () => ({
        original: { authors: [] },
        edits: {},
        sources: {},
        pageUrl: 'https://example.com/',
        academic: false,
      })),
    });
    renderPaper(api);
    expect(await screen.findByText(/서지를 찾지 못했습니다/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('제목'), '직접 적은 제목');
    expect(output('인용문')).toContain('직접 적은 제목');
    expect(api.saveEdits).not.toHaveBeenCalled();
  });

  it('켜짐 스위치와 양식 고르기는 통합 설정을 바꾼다', async () => {
    const { onSettingsChange } = renderPaper(fakeApi());
    await userEvent.click(screen.getByRole('switch', { name: '논문 파일명 자동 변경' }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, enabled: { paper: false, report: true } });
    await userEvent.selectOptions(screen.getByLabelText('양식'), 'builtin:apa');
    expect(onSettingsChange).toHaveBeenLastCalledWith({
      ...DEFAULT_SETTINGS,
      activePreset: { ...DEFAULT_SETTINGS.activePreset, paper: 'builtin:apa' },
    });
  });

  it('고른 양식(사용자 프리셋 포함)으로 미리보기를 만든다', async () => {
    const mine: Template = {
      id: 'user:1',
      name: '연도 먼저',
      locale: 'ko',
      byType: {
        default: [
          { kind: 'field', field: 'year' },
          { kind: 'text', text: ' ' },
          { kind: 'field', field: 'title' },
        ],
      },
    };
    renderPaper(
      fakeApi(),
      { ...DEFAULT_SETTINGS, activePreset: { paper: 'user:1', report: 'builtin:report-citation' } },
      [mine],
    );
    await waitFor(() => expect(output('다운로드 이름')).toBe('2023 「잘못 읽은 제목」.pdf'));
    expect((screen.getByLabelText('양식') as HTMLSelectElement).value).toBe('user:1');
  });

  it('복사·저장 단추', async () => {
    const api = fakeApi();
    renderPaper(api);
    await waitFor(() => expect(output('인용문')).not.toBe(''));
    await userEvent.click(within(screen.getByLabelText('인용문').parentElement as HTMLElement).getByRole('button'));
    expect(api.copyText).toHaveBeenLastCalledWith(output('인용문'));
    expect(await screen.findByText('인용문 복사함')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'BibTeX 복사' }));
    expect(api.copyText.mock.lastCall?.[0]).toMatch(/^@article\{/);
    await userEvent.click(screen.getByRole('button', { name: '.ris 저장' }));
    const [name, text] = api.saveTextFile.mock.lastCall as [string, string];
    expect(name).toMatch(/잘못 읽은 제목.*\.ris$/);
    expect(text).toMatch(/^TY {2}- JOUR/);
  });

  it('저장에 실패하면 알린다', async () => {
    renderPaper(fakeApi({ saveEdits: vi.fn(async () => false) }));
    const title = (await screen.findByLabelText('제목')) as HTMLInputElement;
    await waitFor(() => expect(title.value).not.toBe(''));
    await userEvent.type(title, '!');
    expect(await screen.findByText('고친 값을 저장하지 못했습니다')).toBeTruthy();
  });
});

// D14(사용자 결정: 보고서 방식): 보고서로 표시된 자료(헤리포 보고서)는 미리보기도 백그라운드처럼 보고서 쪽 활성 프리셋으로,
// 인용문은 보고서 인용문("기관, 연도, 『제목』")으로 보인다.
describe('논문 화면: 보고서로 표시된 자료(D14)', () => {
  const REPORT_PAPER: PaperInfo = {
    original: {
      authors: ['(재)백제문화재단'],
      titleMain: '부여 화지산 백제과원 및 둘레길조성사업부지 내 유적',
      publisher: '(재)백제문화재단',
      year: '2025',
      source: 'unknown',
      documentType: 'report',
    },
    edits: {},
    sources: {},
    pageUrl: 'https://heripo.app/basecamp?reportId=4038a7c8-2073-4b8e-b268-54b27d141cfe',
    paperKey: 'title:부여화지산백제과원및둘레길조성사업부지내유적',
    academic: true,
  };
  it('다운로드 이름은 보고서 쪽 활성 프리셋으로, 인용문은 보고서 인용문으로', async () => {
    renderPaper(fakeApi({ paperInfo: vi.fn(async () => structuredClone(REPORT_PAPER)) }), {
      ...DEFAULT_SETTINGS,
      activePreset: { paper: 'builtin:default', report: 'builtin:report-archive' },
    });
    const title = (await screen.findByLabelText('제목')) as HTMLInputElement;
    await waitFor(() => expect(title.value).toBe('부여 화지산 백제과원 및 둘레길조성사업부지 내 유적'));
    expect(output('다운로드 이름')).toBe(
      '(재)백제문화재단 2025 부여 화지산 백제과원 및 둘레길조성사업부지 내 유적.pdf',
    );
    expect(output('인용문')).toBe('(재)백제문화재단, 2025, 『부여 화지산 백제과원 및 둘레길조성사업부지 내 유적』');
  });
});

describe('보고서 화면', () => {
  const REPORT: ReportMeta = {
    reportTitle: '경주 월성 발굴조사 보고서',
    agency: '국립문화유산연구원',
    year: '2024',
    siteName: '경주 월성',
    url: 'https://portal.nrich.go.kr/kor/originalUsrView.do?id=1',
  };

  function renderReport(api: PopupApi, settings: Settings = DEFAULT_SETTINGS) {
    const onSettingsChange = vi.fn();
    render(
      <ReportPanel api={api} tab={TAB} settings={settings} onSettingsChange={onSettingsChange} userPresets={[]} />,
    );
    return { onSettingsChange };
  }

  it('보고서 정보·이름·인용문을 보인다', async () => {
    renderReport(fakeApi({ reportInfo: vi.fn(async () => REPORT) }));
    expect(await screen.findByText('경주 월성 발굴조사 보고서')).toBeTruthy();
    expect(output('인용문')).toBe('국립문화유산연구원, 2024, 『경주 월성 발굴조사 보고서』');
    expect(output('다운로드 이름')).toBe('국립문화유산연구원, 2024, 경주 월성 발굴조사 보고서.pdf');
  });

  it('보고서 페이지가 아니면 안내하고 복사 단추를 끈다', async () => {
    renderReport(fakeApi());
    expect(await screen.findByText(/국가유산 보고서 상세 페이지에서 열어 주세요/)).toBeTruthy();
    expect(within(screen.getByLabelText('인용문').parentElement as HTMLElement).getByRole('button')).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('보고서 켜짐 스위치는 enabled.report만 바꾼다', async () => {
    const { onSettingsChange } = renderReport(fakeApi());
    await userEvent.click(screen.getByRole('switch', { name: '보고서 파일명 자동 변경' }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, enabled: { paper: true, report: false } });
  });

  it('보고서 자동 변경이 꺼져 있으면 상태를 알리고 다시 켤 수 있다', async () => {
    const settings = { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled, report: false } };
    const { onSettingsChange } = renderReport(fakeApi(), settings);
    expect(screen.getByText('꺼져 있습니다. 페이지와 다운로드를 건드리지 않습니다.')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: '보고서 파일명 자동 변경' }));
    expect(onSettingsChange).toHaveBeenCalledWith({ ...settings, enabled: { ...settings.enabled, report: true } });
  });

  it('보고서 양식 변경은 논문 양식을 유지하고 파일명 복사는 미리보기와 같다', async () => {
    const api = fakeApi({ reportInfo: vi.fn(async () => REPORT) });
    const { onSettingsChange } = renderReport(api);
    await screen.findByText('경주 월성 발굴조사 보고서');
    const select = screen.getByLabelText('양식') as HTMLSelectElement;
    const alternative = Array.from(select.options).find((option) => option.value !== select.value);
    if (!alternative) throw new Error('보고서 양식이 하나뿐입니다');
    await userEvent.selectOptions(select, alternative.value);
    expect(onSettingsChange).toHaveBeenCalledWith({
      ...DEFAULT_SETTINGS,
      activePreset: { ...DEFAULT_SETTINGS.activePreset, report: alternative.value },
    });
    const preview = screen.getByLabelText('다운로드 이름') as HTMLTextAreaElement;
    await userEvent.click(within(preview.parentElement as HTMLElement).getByRole('button'));
    expect(api.copyText).toHaveBeenCalledWith(preview.value);
    expect(await screen.findByText('이름 복사함')).toBeTruthy();
  });

  it('탭이 바뀐 후 늦게 도착한 이전 보고서 정보를 표시하지 않는다', async () => {
    let resolveOld!: (value: ReportMeta) => void;
    const oldResult = new Promise<ReportMeta>((resolve) => (resolveOld = resolve));
    const api = fakeApi({
      reportInfo: vi
        .fn()
        .mockReturnValueOnce(oldResult)
        .mockResolvedValueOnce({ ...REPORT, reportTitle: '새 보고서' }),
    });
    const props = { api, settings: DEFAULT_SETTINGS, onSettingsChange: vi.fn(), userPresets: [] };
    const view = render(<ReportPanel {...props} tab={TAB} />);
    view.rerender(<ReportPanel {...props} tab={{ id: 23, url: 'https://example.org/report' }} />);
    expect(await screen.findByText('새 보고서')).toBeTruthy();
    await act(async () => resolveOld(REPORT));
    expect(screen.queryByText('경주 월성 발굴조사 보고서')).toBeNull();
    expect(screen.getByText('새 보고서')).toBeTruthy();
  });

  it('보고서 인용문 복사 결과를 알리고 실패도 표시한다', async () => {
    const api = fakeApi({
      reportInfo: vi.fn(async () => REPORT),
      copyText: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    });
    renderReport(api);
    await screen.findByText('경주 월성 발굴조사 보고서');
    const button = within(screen.getByLabelText('인용문').parentElement as HTMLElement).getByRole('button');
    await userEvent.click(button);
    expect(api.copyText).toHaveBeenCalledWith('국립문화유산연구원, 2024, 『경주 월성 발굴조사 보고서』');
    expect(await screen.findByText('인용문 복사함')).toBeTruthy();
    await userEvent.click(button);
    expect(await screen.findByText('복사하지 못했습니다')).toBeTruthy();
  });
});

describe('팝업 전체', () => {
  it('이전 설정 변환이 실패해도 기존 값을 보존하고 다음 시도에서 다시 변환한다', async () => {
    await storage.setItem('sync:paperRenameSettings', { enabled: false });
    const migrate = vi
      .spyOn(migration, 'migrateLegacySettings')
      .mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      await expect(ensureSettings()).resolves.toBeUndefined();
      expect(await storage.getItem('sync:paperRenameSettings')).toEqual({ enabled: false });
      await ensureSettings();
      expect((await readSettings()).enabled.paper).toBe(false);
      expect(migrate).toHaveBeenCalledTimes(2);
    } finally {
      migrate.mockRestore();
    }
  });

  it('사이트 상태 조회가 실패해도 논문 탭은 사용할 수 있다', async () => {
    const read = vi.spyOn(sitePanel, 'readSiteState').mockRejectedValueOnce(new Error('storage unavailable'));
    try {
      render(<App api={fakeApi()} />);
      expect(await screen.findByRole('switch', { name: '논문 파일명 자동 변경' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: '사이트' })).toBeTruthy();
      expect(read).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
    }
  });

  it.each(['success', 'failure'])('팝업을 닫은 뒤 사이트 상태 조회의 %s 응답은 무시한다', async (outcome) => {
    const state = await sitePanel.readSiteState(TAB);
    const pending = Promise.withResolvers<typeof state>();
    const read = vi.spyOn(sitePanel, 'readSiteState').mockReturnValueOnce(pending.promise);
    try {
      const view = render(<App api={fakeApi()} />);
      await screen.findByRole('tab', { name: '논문' });
      view.unmount();
      await act(async () => {
        if (outcome === 'failure') pending.reject(new Error('storage unavailable'));
        else pending.resolve(state);
      });
      expect(screen.queryByRole('tab', { name: '논문' })).toBeNull();
      expect(read).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
    }
  });

  it('통합 설정이 없으면 옛 키에서 먼저 만든다(꺼 둔 쪽을 켜지 않는다)', async () => {
    await storage.setItem('sync:paperRenameSettings', { enabled: false });
    render(<App api={fakeApi()} />);
    const toggle = await screen.findByRole('switch', { name: '논문 파일명 자동 변경' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect((await readSettings()).enabled).toEqual({ paper: false, report: true });
  });

  it('스위치를 누르면 통합 설정에 저장한다', async () => {
    render(<App api={fakeApi()} />);
    await userEvent.click(await screen.findByRole('switch', { name: '논문 파일명 자동 변경' }));
    await waitFor(async () => expect((await readSettings()).enabled.paper).toBe(false));
  });

  it('보고서 사이트에서 열면 보고서 탭부터', async () => {
    render(<App api={fakeApi({ activeTab: vi.fn(async () => ({ id: 3, url: 'https://www.heritage.go.kr/x' })) })} />);
    const tab = await screen.findByRole('tab', { name: '보고서' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it('설정 단추는 옵션 페이지를 연다', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    await userEvent.click(screen.getByRole('button', { name: '설정' }));
    expect(api.openOptions).toHaveBeenCalled();
  });

  it('현재 탭을 다시 눌러도 스크롤은 유지하고 다른 탭으로 바꾸면 위로 이동한다', async () => {
    const view = render(<App api={fakeApi()} />);
    const paper = await screen.findByRole('tab', { name: '논문' });
    const viewport = view.container.querySelector<HTMLElement>('.popup-shell');
    if (!viewport) throw new Error('popup viewport missing');
    viewport.scrollTop = 100;
    await userEvent.click(paper);
    expect(viewport.scrollTop).toBe(100);
    await userEvent.click(screen.getByRole('tab', { name: '보고서' }));
    expect(viewport.scrollTop).toBe(0);
  });

  it('자동 보정 권한 알림(6.9 D18): 맨 위에 건너뛴 수와 폴더 정리 탭 열기', async () => {
    const api = fakeApi({ autoFixAlert: vi.fn(async () => ({ skipped: 3 })), openLibrary: vi.fn() });
    render(<App api={api} />);
    const banner = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-autofix-banner]');
      if (!found) throw new Error('no banner');
      return found;
    });
    expect(banner.textContent).toContain('폴더 권한을 다시 허용해 주세요');
    expect(banner.textContent).toContain('권한이 없어 건너뛴 다운로드 3개');
    await userEvent.click(screen.getByRole('button', { name: '폴더 정리 열기' }));
    expect(api.openLibrary).toHaveBeenCalledTimes(1);
    expect(api.openOptions).not.toHaveBeenCalled();
  });

  it('폴더 정리 바로 열기를 지원하지 않으면 알림에서 일반 설정을 연다', async () => {
    const api = fakeApi({ autoFixAlert: vi.fn(async () => ({ skipped: 1 })) });
    render(<App api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '폴더 정리 열기' }));
    expect(api.openOptions).toHaveBeenCalledOnce();
  });

  it('자동 보정 알림 조회가 실패해도 팝업은 열리고 알림은 표시하지 않는다', async () => {
    const api = fakeApi({ autoFixAlert: vi.fn(async () => Promise.reject(new Error('storage unavailable'))) });
    render(<App api={api} />);
    expect(await screen.findByRole('tab', { name: '논문' })).toBeTruthy();
    expect(document.querySelector('[data-autofix-banner]')).toBeNull();
  });

  it('이전 API의 늦은 탭과 알림 조회가 새 상태를 덮지 않는다', async () => {
    const oldTab = Promise.withResolvers<ActiveTab>();
    const oldAlert = Promise.withResolvers<{ skipped: number } | null>();
    const oldApi = fakeApi({ activeTab: () => oldTab.promise, autoFixAlert: () => oldAlert.promise });
    const newApi = fakeApi({
      activeTab: async () => ({ id: 3, url: 'https://www.heritage.go.kr/x' }),
      autoFixAlert: async () => null,
    });
    const view = render(<App api={oldApi} />);
    view.rerender(<App api={newApi} />);
    expect((await screen.findByRole('tab', { name: '보고서' })).getAttribute('aria-selected')).toBe('true');
    await act(async () => {
      oldTab.resolve(TAB);
      oldAlert.resolve({ skipped: 3 });
    });
    expect(screen.getByRole('tab', { name: '보고서' }).getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-autofix-banner]')).toBeNull();
  });

  it('알림이 없거나 건너뛴 것이 없으면 그만큼만 보인다', async () => {
    render(<App api={fakeApi({ autoFixAlert: vi.fn(async () => ({ skipped: 0 })) })} />);
    const banner = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-autofix-banner]');
      if (!found) throw new Error('no banner');
      return found;
    });
    expect(banner.textContent).not.toContain('건너뛴');
    cleanup();
    const quiet = fakeApi({ autoFixAlert: vi.fn(async () => null) });
    render(<App api={quiet} />);
    await screen.findByRole('tab', { name: '논문' });
    expect(document.querySelector('[data-autofix-banner]')).toBeNull();
    expect(quiet.autoFixAlert).toHaveBeenCalled();
  });
});

describe('팝업 도우미', () => {
  it('presetSide: 한쪽에만 있는 필드로 가린다', () => {
    const t = (fields: string[]): Template => ({
      id: 'user:x',
      name: 'x',
      locale: 'ko',
      byType: { default: fields.map((field) => ({ kind: 'field', field }) as never) },
    });
    expect(presetSide(t(['authors', 'title']))).toBe('paper');
    expect(presetSide(t(['siteName', 'title']))).toBe('report');
    expect(presetSide(t(['title', 'year']))).toBe('both');
  });

  it('resolvePreset: 없는 ID나 다른 쪽 내장 프리셋이면 그쪽 기본(백그라운드와 같다)', () => {
    expect(resolvePreset('paper', 'user:gone', []).id).toBe('builtin:default');
    expect(resolvePreset('report', 'builtin:apa', []).id).toBe('builtin:report-citation');
  });

  it('fieldValueFromText·filenameByteLimit', () => {
    expect(fieldValueFromText('authors', '홍길동; 김철수,  ,박영희')).toEqual(['홍길동', '김철수', '박영희']);
    expect(fieldValueFromText('titleMain', ' 제목 ')).toBe(' 제목 ');
    expect(filenameByteLimit('Windows')).toBe(0);
    expect(filenameByteLimit('macOS')).toBe(235);
  });
});

describe('뷰어에서 PDF 받기', () => {
  it('뷰어에서 고친 제목을 포함한 미리보기 이름으로 받는다', async () => {
    const api = fakeApi({ paperInfo: async () => ({ ...PAPER, pdfViewer: TAB }) });
    renderPaper(api);
    const user = userEvent.setup();
    const title = await screen.findByDisplayValue('잘못 읽은 제목');
    await user.clear(title);
    await user.type(title, '수정 제목');
    await user.click(screen.getByRole('button', { name: '이 이름으로 PDF 받기' }));
    expect(api.saveViewerPdf).toHaveBeenCalledWith(TAB, expect.stringContaining('수정 제목'));
  });
  it('RISS 학위논문에서 원문이 보이지 않으면 대학 사이트 설정을 안내한다', async () => {
    const openSites = vi.fn();
    const tab = { ...TAB, url: TAB.url + '&p_mat_type=be54d9b8bc7cdb09' };
    render(
      <PaperPanel
        api={fakeApi({ openSites })}
        tab={tab}
        settings={DEFAULT_SETTINGS}
        onSettingsChange={vi.fn()}
        userPresets={[]}
      />,
    );
    await userEvent.setup().click(await screen.findByRole('button', { name: '사이트 설정 열기' }));
    expect(openSites).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '이 이름으로 PDF 받기' })).toBeNull();
  });
  it('일반 상세에서는 받기 버튼을 숨긴다', async () => {
    renderPaper(fakeApi());
    await screen.findByDisplayValue('잘못 읽은 제목');
    expect(screen.queryByRole('button', { name: '이 이름으로 PDF 받기' })).toBeNull();
  });
});
