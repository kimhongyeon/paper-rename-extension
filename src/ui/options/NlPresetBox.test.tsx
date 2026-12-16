// 5.6(PLAN.md 11.6의 3): 옵션 양식 화면의 "문장으로 만들기". 결과는 저장하지 않은 초안으로 열리고(견본 미리보기),
// "저장"을 눌러야 내 양식이 된다. 모델을 쓸 수 없으면 단추는 비활성이고 이유를 보인다.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../core/config/settings';
import type { NlPresetOutput } from '../../core/llm/tasks/nl-preset';
import { listUserPresets } from '../../core/storage/user-presets';
import { NlPresetBox, type NlPresetApi } from './NlPresetBox';
import { t } from '../i18n';
import { PresetEditor } from './PresetEditor';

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

describe('문장으로 만들기(5.6, D16: 문장 읽기가 먼저)', () => {
  it('공백만 입력하면 만들 수 없고 모델 호출이나 초안 생성도 하지 않는다', async () => {
    const api = fakeApi();
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    await userEvent.type(screen.getByLabelText(t('options.nlPreset.label')), '   ');
    const button = screen.getByRole('button', { name: t('options.nlPreset.make') }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await userEvent.click(button);
    expect(api.run).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('문장에 제어 문자가 섞여도 양식 이름에는 남기지 않는다', async () => {
    const api = fakeApi();
    renderEditor(api);
    fireEvent.change(screen.getByLabelText('원하는 양식을 문장으로 적기'), { target: { value: '제목\u0001연도' } });
    await userEvent.click(screen.getByRole('button', { name: '문장으로 만들기' }));
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('제목 연도');
    expect(api.run).not.toHaveBeenCalled();
  });

  it('이름으로 쓸 글자가 없는 문장으로 모델 초안을 만들면 기본 이름을 쓴다', async () => {
    const api = fakeApi();
    renderEditor(api);
    fireEvent.change(screen.getByLabelText('원하는 양식을 문장으로 적기'), { target: { value: '\u0001' } });
    await userEvent.click(screen.getByRole('button', { name: '문장으로 만들기' }));
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe(t('options.presets.newPreset'));
    expect(api.run).toHaveBeenCalledOnce();
  });

  it('문장에서 읽히면 모델을 부르지 않고 초안으로 열어 미리보기를 보이며, 저장해야 내 양식이 된다', async () => {
    const api = fakeApi();
    renderEditor(api);
    await make('저자 연도 제목, 연도는 괄호');
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('저자 연도 제목, 연도는 괄호');
    expect(api.run).not.toHaveBeenCalled();
    expect(preview('일반 논문')).toBe('김영희·박철수, (2025), 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」.pdf');
    expect(await listUserPresets()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(async () =>
      expect((await listUserPresets()).map((p) => p.name)).toEqual(['저자 연도 제목, 연도는 괄호']),
    );
  });

  it('보고서 양식 선택을 반영하고 모델 오류는 안내만 하며 초안을 만들지 않는다', async () => {
    const api = fakeApi({ run: vi.fn(async () => ({ ok: false as const, reason: 'quota' as const })) });
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    await userEvent.selectOptions(screen.getByLabelText(t('options.nlPreset.side')), 'report');
    await userEvent.type(screen.getByLabelText(t('options.nlPreset.label')), '알아서 정리해 줘');
    await userEvent.click(screen.getByRole('button', { name: t('options.nlPreset.make') }));
    expect(await screen.findByText(t('llm.reason.quota'))).toBeTruthy();
    expect(api.run).toHaveBeenCalledWith('알아서 정리해 줘', 'report');
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('모델 호출이 예외로 끝나도 문장을 보존하고 다시 시도할 수 있다', async () => {
    const api = fakeApi({
      run: vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ ok: true, value: OUTPUT }),
    });
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    await make('알아서 정리해 줘');
    expect(await screen.findByText(t('llm.reason.error'))).toBeTruthy();
    expect((screen.getByLabelText(t('options.nlPreset.label')) as HTMLTextAreaElement).value).toBe('알아서 정리해 줘');
    expect(onDraft).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: t('options.nlPreset.make') }));
    await waitFor(() => expect(onDraft).toHaveBeenCalledOnce());
  });

  it('모델 응답을 기다리는 동안 문장이나 자료 유형을 바꾸면 이전 초안을 열지 않는다', async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<NlPresetApi['run']>>>();
    const api = fakeApi({ run: vi.fn(() => pending.promise) });
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    await make('알아서 정리해 줘');
    const input = screen.getByLabelText(t('options.nlPreset.label')) as HTMLTextAreaElement;
    await userEvent.clear(input);
    await userEvent.type(input, '보고서 제목');
    await userEvent.selectOptions(screen.getByLabelText(t('options.nlPreset.side')), 'report');
    await act(async () => pending.resolve({ ok: true, value: OUTPUT }));
    expect(onDraft).not.toHaveBeenCalled();
    expect(input.value).toBe('보고서 제목');
    await userEvent.click(screen.getByRole('button', { name: t('options.nlPreset.make') }));
    expect(onDraft).toHaveBeenCalledWith(expect.any(Object), 'report', '보고서 제목');
    expect(api.run).toHaveBeenCalledOnce();
  });

  it('보고서 양식을 문장에서 만들면 보고서 미리보기로 열고 아직 저장하지 않는다', async () => {
    const api = fakeApi();
    renderEditor(api);
    await userEvent.selectOptions(screen.getByLabelText(t('options.nlPreset.side')), 'report');
    await make('발행기관 연도 제목');
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('발행기관 연도 제목');
    expect(screen.getByRole('region', { name: '미리보기' }).textContent).toContain('보고서');
    expect(api.run).not.toHaveBeenCalled();
    expect(await listUserPresets()).toEqual([]);
  });

  it('알 수 없는 자료 유형이 선택되면 논문 양식으로 처리한다', async () => {
    const api = fakeApi();
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    const select = screen.getByLabelText(t('options.nlPreset.side')) as HTMLSelectElement;
    const option = document.createElement('option');
    option.value = 'unknown';
    option.textContent = '알 수 없는 유형';
    select.add(option);
    await userEvent.selectOptions(select, 'unknown');
    await make('저자 연도 제목');
    expect(onDraft).toHaveBeenCalledWith(expect.any(Object), 'paper', '저자 연도 제목');
    expect(api.run).not.toHaveBeenCalled();
  });

  it('모델 사용 불가 사유가 없으면 설정 안내를 보여 준다', async () => {
    const api = fakeApi({ status: vi.fn(async () => ({ available: false })) });
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    await screen.findByText(t('options.nlPreset.hintNoModel'));
    await userEvent.type(screen.getByLabelText(t('options.nlPreset.label')), '알아서 정리해 줘');
    await userEvent.click(screen.getByRole('button', { name: t('options.nlPreset.make') }));
    expect(await screen.findByText(new RegExp(t('llm.reason.notConfigured')))).toBeTruthy();
    expect(api.run).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('모델 상태 조회가 실패해도 문장에서 읽을 수 있는 양식은 만들 수 있다', async () => {
    const api = fakeApi({ status: vi.fn().mockRejectedValue(new Error('unavailable')) });
    const onDraft = vi.fn();
    render(<NlPresetBox api={api} onDraft={onDraft} />);
    expect(await screen.findByText(t('options.nlPreset.hintNoModel'))).toBeTruthy();
    await make('저자 연도 제목');
    expect(onDraft).toHaveBeenCalledWith(expect.any(Object), 'paper', '저자 연도 제목');
    expect(api.run).not.toHaveBeenCalled();
  });

  it('저장하지 않은 초안에서 다른 양식을 고르면 먼저 묻는다', async () => {
    renderEditor(fakeApi());
    await make('저자 연도 제목');
    await screen.findByLabelText('이름');
    await userEvent.click(screen.getByRole('button', { name: /기본 확장 양식/ }));
    expect(screen.getByText('저장하지 않은 변경이 있습니다.')).toBeTruthy();
  });

  it('모델이 없어도 단추는 켜져 있고, 문장에서 읽히면 초안을 연다', async () => {
    const api = fakeApi({ status: vi.fn(async () => ({ available: false, reason: 'needs-download' as const })) });
    renderEditor(api);
    expect(await screen.findByText(/AI 없이 초안을 만듭니다/)).toBeTruthy();
    await make('연도_제목');
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('연도_제목');
    expect(preview('일반 논문')).toBe('2025_「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」.pdf');
    expect(api.run).not.toHaveBeenCalled();
  });

  it('문장에서 못 찾으면 모델에 묻고(답도 대조), 모델이 없으면 못 찾았다는 말과 이유를 보인다', async () => {
    const api = fakeApi({
      run: vi.fn(async () => ({ ok: true as const, value: { ...OUTPUT, fields: [item('doi', 'default', '')] } })),
    });
    renderEditor(api);
    await make('식별자만 남겨 줘');
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('식별자만 남겨 줘');
    expect(api.run).toHaveBeenCalledWith('식별자만 남겨 줘', 'paper');
    cleanup();
    const bad = fakeApi({
      run: vi.fn(async () => ({ ok: true as const, value: { ...OUTPUT, fields: [item('siteName')] } })),
    });
    renderEditor(bad);
    await make('발굴 유적 이름');
    expect(await screen.findByText('문장에서 양식에 넣을 항목(저자·연도·제목 등)을 찾지 못했습니다.')).toBeTruthy();
    expect(screen.queryByLabelText('이름')).toBeNull();
    cleanup();
    const off = fakeApi({ status: vi.fn(async () => ({ available: false, reason: 'needs-download' as const })) });
    renderEditor(off);
    await make('식별자만 남겨 줘');
    expect(
      await screen.findByText(
        '문장에서 양식에 넣을 항목(저자·연도·제목 등)을 찾지 못했습니다. 내장 AI 모델을 먼저 내려받아야 합니다(설정의 AI 탭).',
      ),
    ).toBeTruthy();
    expect(off.run).not.toHaveBeenCalled();
  });
});
