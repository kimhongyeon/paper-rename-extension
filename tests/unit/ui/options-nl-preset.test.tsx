// 5.6(PLAN.md 11.6의 3): 옵션 양식 화면의 "문장으로 만들기". 결과는 저장하지 않은 초안으로 열리고(견본 미리보기),
// "저장"을 눌러야 내 양식이 된다. 모델을 쓸 수 없으면 단추는 비활성이고 이유를 보인다.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../src/core/config/settings';
import type { NlPresetOutput } from '../../../src/core/llm/tasks/nl-preset';
import { listUserPresets } from '../../../src/core/storage/user-presets';
import type { NlPresetApi } from '../../../src/ui/options/NlPresetBox';
import { PresetEditor } from '../../../src/ui/options/PresetEditor';

afterEach(cleanup);

const item = (field: string, wrap: NlPresetOutput['fields'][number]['wrap'] = 'default', separator = ', ') => ({
  field,
  wrap,
  maxAuthors: 0,
  separator,
});
const OUTPUT: NlPresetOutput = {
  name: '연도 괄호 양식',
  locale: 'default',
  fields: [item('authors', 'default', ' '), item('year', 'parens'), item('title', 'default', '')],
};

function fakeApi(overrides: Partial<NlPresetApi> = {}) {
  return {
    status: vi.fn(async () => ({ available: true })),
    run: vi.fn(async () => ({ ok: true as const, value: OUTPUT })),
    ...overrides,
  } satisfies NlPresetApi;
}

const renderEditor = (nlApi: NlPresetApi) =>
  render(<PresetEditor settings={DEFAULT_SETTINGS} onSettingsChange={vi.fn()} downloadFile={vi.fn()} nlApi={nlApi} />);

const preview = (label: string) => {
  const dt = within(screen.getByRole('region', { name: '미리보기' })).getByText(label);
  return (dt.nextElementSibling as HTMLElement).textContent;
};

async function make(sentence: string) {
  await userEvent.type(screen.getByLabelText('원하는 양식을 문장으로 적기'), sentence);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '문장으로 만들기' }) as HTMLButtonElement).disabled).toBe(false),
  );
  await userEvent.click(screen.getByRole('button', { name: '문장으로 만들기' }));
}

describe('문장으로 만들기(5.6)', () => {
  it('초안으로 열어 미리보기를 보이고, 저장해야 내 양식이 된다', async () => {
    const api = fakeApi();
    renderEditor(api);
    await make('저자 연도 제목, 연도는 괄호');
    expect(api.run).toHaveBeenCalledWith('저자 연도 제목, 연도는 괄호', 'paper');
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('저자 연도 제목, 연도는 괄호');
    expect(preview('일반 논문')).toBe('김영희·박철수, (2025), 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」.pdf');
    expect(await listUserPresets()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(async () =>
      expect((await listUserPresets()).map((p) => p.name)).toEqual(['저자 연도 제목, 연도는 괄호']),
    );
  });

  it('저장하지 않은 초안에서 다른 양식을 고르면 먼저 묻는다', async () => {
    renderEditor(fakeApi());
    await make('저자 연도 제목');
    await screen.findByLabelText('이름');
    await userEvent.click(screen.getByRole('button', { name: /기본 확장 양식/ }));
    expect(screen.getByText('저장하지 않은 변경이 있습니다.')).toBeTruthy();
  });

  it('쓸 수 있는 토큰이 없으면 초안을 열지 않고, 모델을 쓸 수 없으면 단추는 비활성이고 이유를 보인다', async () => {
    renderEditor(
      fakeApi({
        run: vi.fn(async () => ({ ok: true as const, value: { ...OUTPUT, fields: [item('siteName')] } })),
      }),
    );
    await make('발굴 유적 이름');
    expect(await screen.findByText('AI 모델의 답을 쓸 수 없었습니다. 다시 시도해 주세요.')).toBeTruthy();
    expect(screen.queryByLabelText('이름')).toBeNull();
    cleanup();
    renderEditor(fakeApi({ status: vi.fn(async () => ({ available: false, reason: 'needs-download' as const })) }));
    expect(await screen.findByText('내장 AI 모델을 먼저 내려받아야 합니다(설정의 일반 탭).')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('원하는 양식을 문장으로 적기'), '제목만');
    expect((screen.getByRole('button', { name: '문장으로 만들기' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('모델 답을 쓸 수 없어도 문장에서 읽히면 초안을 연다(문장이 정한다)', async () => {
    renderEditor(fakeApi({ run: vi.fn(async () => ({ ok: false as const, reason: 'invalid-output' as const })) }));
    await make('연도_제목');
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('연도_제목');
    expect(preview('일반 논문')).toBe('2025_「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」.pdf');
  });
});
