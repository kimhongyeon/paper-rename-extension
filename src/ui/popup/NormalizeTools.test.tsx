// 5.7(PLAN.md 11.6의 4): 팝업의 표기 정리. 기관명 정리는 앞→뒤를 보이고 적용하면 고친 값(되돌릴 수 있다),
// 영어 인용문은 페이지의 영어 정보로만, 모든 저자의 로마자 이름을 알 때만 만든다. 모델은 부르지 않는다.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../core/config/settings';
import type { ActiveTab, PaperInfo, PopupApi } from './api';
import { englishMeta } from './english-citation';
import { PaperPanel } from './PaperPanel';

afterEach(cleanup);

const TAB: ActiveTab = { id: 22, url: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1' };
const INFO: PaperInfo = {
  original: {
    authors: ['김철수', '이영희'],
    titleMain: '한국 고대 성곽의 축조 기법',
    year: '2023',
    journalName: '한국성곽학보',
    publisher: '한국성곽학회 (KFS)',
    source: 'RISS',
    titleEn: 'A Study on Construction Techniques of Ancient Korean Fortresses',
    journalEn: 'Journal of Korean Fortress Studies',
    authorsEn: ['Kim Cheolsu', 'Lee Younghee'],
  },
  edits: {},
  sources: { authors: 'page', titleMain: 'page', year: 'page', journalName: 'page', publisher: 'page' },
  pageUrl: TAB.url as string,
  paperKey: 'id:www.riss.kr:control_no:A1',
  academic: true,
};

function fakeApi(info: PaperInfo = INFO) {
  return {
    activeTab: vi.fn(async () => TAB),
    paperInfo: vi.fn(async () => structuredClone(info)),
    saveEdits: vi.fn(async () => true),
    llmStatus: vi.fn(async () => ({ available: true })),
    requestPermission: vi.fn(async () => true),
    unlockVault: vi.fn(async () => true),
    estimateBib: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
    saveEstimate: vi.fn(async () => true),
    learnState: vi.fn(async () => ({ access: 'unsupported' as const, learned: false })),
    learnSite: vi.fn(async () => ({ ok: false as const, reason: 'error' as const })),
    saveLearned: vi.fn(async () => true),
    reportInfo: vi.fn(async () => null),
    copyText: vi.fn(async () => true),
    saveViewerPdf: vi.fn(async () => true),
    saveTextFile: vi.fn(async () => true),
    openOptions: vi.fn(),
  } as PopupApi & Record<string, ReturnType<typeof vi.fn>>;
}

const renderPaper = (api: PopupApi) =>
  render(<PaperPanel api={api} tab={TAB} settings={DEFAULT_SETTINGS} onSettingsChange={vi.fn()} userPresets={[]} />);

describe('표기 정리(5.7)', () => {
  it('앞→뒤를 보이고, 적용하면 고친 값으로 넣어 되돌릴 수 있다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '표기 정리' }));
    expect(screen.getByText('한국성곽학회 (KFS)')).toBeTruthy();
    expect(api.saveEdits).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '적용' }));
    expect((screen.getByLabelText('발행기관') as HTMLInputElement).value).toBe('한국성곽학회');
    await waitFor(() =>
      expect(api.saveEdits).toHaveBeenLastCalledWith(expect.objectContaining({ paperKey: INFO.paperKey }), {
        publisher: '한국성곽학회',
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: '발행기관 원래 값으로' }));
    expect((screen.getByLabelText('발행기관') as HTMLInputElement).value).toBe('한국성곽학회 (KFS)');
  });

  it('정리 제안을 취소하면 원래 값을 유지한다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '표기 정리' }));
    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('button', { name: '적용' })).toBeNull();
    expect((screen.getByLabelText('발행기관') as HTMLInputElement).value).toBe('한국성곽학회 (KFS)');
    expect(api.saveEdits).not.toHaveBeenCalled();
  });

  it('정리할 것이 없으면 알리고 아무것도 바꾸지 않는다', async () => {
    const api = fakeApi({ ...INFO, original: { ...INFO.original, publisher: '한국성곽학회' } });
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '표기 정리' }));
    expect(await screen.findByText('정리할 표기가 없습니다.')).toBeTruthy();
    expect(api.saveEdits).not.toHaveBeenCalled();
  });
});

describe('영어 인용문(5.7)', () => {
  it('페이지의 영어 제목·로마자 이름으로 만들고 한글을 섞지 않는다', async () => {
    renderPaper(fakeApi());
    await userEvent.click(await screen.findByRole('button', { name: '영어 인용문' }));
    const value = ((await screen.findByLabelText('영어 인용문')) as HTMLTextAreaElement).value;
    expect(value).toContain('A Study on Construction Techniques of Ancient Korean Fortresses');
    expect(value).toContain('Journal of Korean Fortress Studies');
    expect(value).not.toMatch(/[가-힣]/);
  });

  it('영어 인용문을 복사한다', async () => {
    const api = fakeApi();
    renderPaper(api);
    await userEvent.click(await screen.findByRole('button', { name: '영어 인용문' }));
    const output = await screen.findByLabelText('영어 인용문');
    const parent = output.closest('.output-field') as HTMLElement;
    const button = parent.querySelector('button') as HTMLButtonElement;
    await userEvent.click(button);
    await waitFor(() => expect(api.copyText).toHaveBeenCalledWith((output as HTMLTextAreaElement).value));
  });

  it('로마자 이름을 모르는 저자가 있으면 만들지 않고, 영어 제목이 없으면 단추가 없다', async () => {
    renderPaper(fakeApi({ ...INFO, original: { ...INFO.original, authorsEn: ['', 'Lee Younghee'] } }));
    await userEvent.click(await screen.findByRole('button', { name: '영어 인용문' }));
    expect(await screen.findByText('로마자 이름을 모르는 저자가 있어 영어 인용문을 만들 수 없습니다.')).toBeTruthy();
    cleanup();
    const { titleEn: _drop, ...rest } = INFO.original;
    renderPaper(fakeApi({ ...INFO, original: rest }));
    await screen.findByRole('button', { name: '표기 정리' });
    expect(screen.queryByRole('button', { name: '영어 인용문' })).toBeNull();
  });

  it('englishMeta: 이미 로마자인 저자는 그대로, 한글 발행처는 비운다', () => {
    const result = englishMeta({
      authors: ['김철수', 'John Smith'],
      authorsEn: ['Kim Cheolsu', ''],
      titleMain: '제목',
      titleEn: 'A Title',
      publisher: '한국고고학회',
    });
    expect(result.ok && result.meta).toMatchObject({
      authors: ['Kim Cheolsu', 'John Smith'],
      titleMain: 'A Title',
      publisher: '',
    });
  });
});
