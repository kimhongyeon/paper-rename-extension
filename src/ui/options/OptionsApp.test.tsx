// 3.11(PLAN.md 9.5): React 옵션 페이지. 저장소는 WXT fakeBrowser, 설정 변경은 콜백으로 본다.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from 'wxt/utils/storage';
import { DEFAULT_SETTINGS, readSettings, settingsItem, type Settings } from '../../core/config/settings';
import type { Template } from '../../core/format/template';
import { BUILTIN_PAPER_PRESETS } from '../../core/format/presets';
import { exportPresetsJson, listUserPresets, saveUserPreset, USER_PRESETS_MAX } from '../../core/storage/user-presets';
import * as presetStorage from '../../core/storage/user-presets';
import { GeneralPanel } from './GeneralPanel';
import { OptionsApp } from './OptionsApp';
import { PresetEditor } from './PresetEditor';
import * as presetsHook from '../hooks/use-user-presets';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderEditor(settings: Settings = DEFAULT_SETTINGS) {
  const onSettingsChange = vi.fn();
  const downloadFile = vi.fn();
  render(<PresetEditor settings={settings} onSettingsChange={onSettingsChange} downloadFile={downloadFile} />);
  return { onSettingsChange, downloadFile };
}

const preview = (label: string) => {
  const dt = within(screen.getByRole('region', { name: '미리보기' })).getByText(label);
  return (dt.nextElementSibling as HTMLElement).textContent;
};

const mine: Template = {
  id: 'draft',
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

describe('양식 편집기', () => {
  it('기본 항목이 빠진 양식이 전달돼도 미리보기는 제목으로 표시하고 화면이 멈추지 않는다', () => {
    const invalid = { ...mine, id: 'user:damaged', name: '손상된 양식', byType: {} } as unknown as Template;
    vi.spyOn(presetsHook, 'useUserPresets').mockReturnValue({ userPresets: [invalid], reload: vi.fn(async () => {}) });
    renderEditor({ ...DEFAULT_SETTINGS, activePreset: { ...DEFAULT_SETTINGS.activePreset, paper: invalid.id } });
    expect(screen.getByLabelText('이름')).toHaveProperty('value', '손상된 양식');
    expect(screen.queryByLabelText('배열')).toBeNull();
    expect(screen.getByRole('region', { name: '미리보기' }).textContent).toContain('.pdf');
  });
  it('기본 양식은 고칠 수 없고, 복제해서 고친 뒤 저장하면 내 양식이 된다', async () => {
    renderEditor();
    expect(await screen.findByText('읽기 전용')).toBeTruthy();
    expect(preview('일반 논문')).toBe(
      '김영희·박철수, 2025, 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」, 『문학연구』 42(3), 문학연구회.pdf',
    );
    await userEvent.click(screen.getByRole('button', { name: '복사해서 편집' }));
    const name = screen.getByLabelText('이름') as HTMLInputElement;
    expect(name.value).toBe('기본 확장 양식 사본');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    const saved = await listUserPresets();
    expect(saved.map((preset) => preset.name)).toEqual(['기본 확장 양식 사본']);
    expect(within(screen.getByRole('navigation', { name: '양식 목록' })).getByText('기본 확장 양식 사본')).toBeTruthy();
  });

  it('새 양식의 저장 클릭이 연속으로 겹쳐도 하나만 저장한다', async () => {
    const pending = Promise.withResolvers<presetStorage.SaveResult>();
    const save = vi
      .spyOn(presetStorage, 'saveUserPreset')
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ ok: false, reason: 'storage' });
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    const button = screen.getByRole('button', { name: '저장' });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(save).toHaveBeenCalledOnce();
    expect(button).toHaveProperty('disabled', true);
    const name = screen.getByLabelText('이름') as HTMLInputElement;
    const originalName = name.value;
    expect(name.closest('fieldset')).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '저장 중' })).toHaveProperty('disabled', true);
    await userEvent.type(name, '저장 중 수정');
    expect(name.value).toBe(originalName);
    const list = screen.getByRole('navigation', { name: '양식 목록' });
    await userEvent.click(within(list).getByText('기본 확장 양식'));
    expect((screen.getByLabelText('이름') as HTMLInputElement).value).toBe(originalName);
    await act(async () => pending.resolve({ ok: false, reason: 'storage' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(name.closest('fieldset')).toHaveProperty('disabled', false);
    expect(button).toHaveProperty('disabled', false);
    await userEvent.click(button);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('양식 저장이 예외로 실패해도 초안을 유지하고 다시 저장할 수 있다', async () => {
    const originalSave = presetStorage.saveUserPreset;
    const save = vi.spyOn(presetStorage, 'saveUserPreset').mockRejectedValueOnce(new Error('storage unavailable'));
    save.mockImplementationOnce(originalSave);
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    const name = screen.getByLabelText('이름') as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, '보존할 양식');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toContain('저장하지 못했습니다');
    expect(name.value).toBe('보존할 양식');
    expect(name.closest('fieldset')).toHaveProperty('disabled', false);
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    expect((await listUserPresets()).map((preset) => preset.name)).toContain('보존할 양식');
  });

  it('손상된 내 양식 목록에 기본 양식이 섞여도 기본 양식 삭제를 막는다', async () => {
    const builtin = structuredClone(BUILTIN_PAPER_PRESETS[0]!);
    vi.spyOn(presetsHook, 'useUserPresets').mockReturnValue({ userPresets: [builtin], reload: vi.fn(async () => {}) });
    const remove = vi.spyOn(presetStorage, 'deleteUserPreset');
    const { onSettingsChange } = renderEditor();
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    expect(remove).not.toHaveBeenCalled();
    expect(onSettingsChange).not.toHaveBeenCalled();
    expect(BUILTIN_PAPER_PRESETS[0]?.id).toBe(builtin.id);
  });

  it('기본 양식의 학위논문 배열은 미리 볼 수 있지만 직접 고칠 수 없다', async () => {
    renderEditor();
    await screen.findByText('읽기 전용');
    await userEvent.click(screen.getByRole('tab', { name: '학위논문' }));
    expect(screen.getByText(/학위논문은 기본 배열을 따르고/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '학위논문만 따로 고치기' })).toBeNull();
    expect(preview('학위논문')).toBeTruthy();
  });

  it('학위논문 배열이 없는 내장 양식은 기본 배열을 읽기 전용으로 보여 준다', async () => {
    const preset = BUILTIN_PAPER_PRESETS[0]!;
    const thesis = preset.byType.thesis;
    delete preset.byType.thesis;
    try {
      renderEditor();
      await screen.findByText('읽기 전용');
      await userEvent.click(screen.getByRole('tab', { name: '학위논문' }));
      expect(screen.getByText('학위논문도 기본 배열을 씁니다.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: '학위논문용 따로 만들기' })).toBeNull();
      expect(preview('학위논문')).toBeTruthy();
    } finally {
      preset.byType.thesis = thesis;
    }
  });

  it('팔레트로 넣고 고른 칩의 옵션을 바꾸면 미리보기가 따라간다', async () => {
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    // 새 양식은 기본 양식에서 시작한다. 칩을 모두 지우고 새로 넣는다.
    const chips = () =>
      screen.queryAllByRole('button').filter((b) => /번째\)$/.test(b.getAttribute('aria-label') ?? ''));
    while (chips().length) {
      chips()[0]!.focus();
      await userEvent.keyboard('{Delete}');
    }
    await userEvent.click(screen.getByRole('button', { name: '연도 넣기' }));
    await userEvent.click(screen.getByRole('button', { name: '␣ 넣기' }));
    await userEvent.click(screen.getByRole('button', { name: '제목 넣기' }));
    expect(preview('일반 논문')).toBe('2025 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」.pdf');
    // 마지막에 넣은 제목 칩이 골라져 있다: 괄호를 『』로
    await userEvent.selectOptions(screen.getByLabelText('괄호'), 'double-corner');
    expect(preview('일반 논문')).toBe('2025 『근대 문학의 매체성과 독자: 잡지 문화를 중심으로』.pdf');
    await userEvent.selectOptions(screen.getByLabelText('괄호'), 'none');
    expect(preview('일반 논문')).toBe('2025 근대 문학의 매체성과 독자: 잡지 문화를 중심으로.pdf');
  });

  it('키보드로 칩을 옮긴다(Alt+←), 옵션 칸의 단추로도', async () => {
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    const year = screen.getByRole('button', { name: '연도 (3번째)' });
    year.focus();
    await userEvent.keyboard('{Alt>}{ArrowLeft}{ArrowLeft}{/Alt}');
    // 연도가 맨 앞으로: 구분 글자(", ")는 두 값 사이에만 나오므로 연도와 저자가 붙는다.
    expect(screen.getByRole('button', { name: '연도 (1번째)' })).toBe(document.activeElement);
    expect(preview('일반 논문').startsWith('2025김영희·박철수, ')).toBe(true);
    // 키보드로 옮긴 칩이 골라져 있다: 옵션 칸의 단추로 한 칸 뒤로
    await userEvent.click(screen.getByRole('button', { name: '뒤로 옮기기' }));
    expect(screen.getByRole('button', { name: '연도 (2번째)' })).toBeTruthy();
  });

  it('묶음을 넣고 그 안에 항목을 넣는다, 비면 통째로 빠진다', async () => {
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    await userEvent.click(screen.getByRole('button', { name: '( 묶음 ) 넣기' }));
    const before = preview('일반 논문');
    expect(before.includes('()')).toBe(false);
    // 묶음이 골라진 채로 쪽을 누르면 묶음 안에 들어간다
    await userEvent.click(screen.getByRole('button', { name: '쪽 넣기' }));
    expect(screen.getByRole('button', { name: /쪽 \(묶음 안 1번째\)/ })).toBeTruthy();
    expect(preview('일반 논문')).toMatch(/\(15-42쪽\)\.pdf$/);
  });

  it('복제한 양식의 학위논문 배열은 기본 배열을 고치면 함께 따라간다, 따로 고치면 그때부터 따로', async () => {
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '복사해서 편집' }));
    screen.getByRole('button', { name: '연도 (3번째)' }).focus();
    await userEvent.keyboard('{Alt>}{ArrowLeft}{ArrowLeft}{/Alt}');
    expect(preview('학위논문').startsWith('2024')).toBe(true);
    expect(preview('학위논문')).toContain('서울대학교 대학원 석사학위논문');
    await userEvent.click(screen.getByRole('tab', { name: '학위논문' }));
    expect(screen.getByText(/학위논문은 기본 배열을 따르고/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '학위논문만 따로 고치기' }));
    screen.getByRole('button', { name: '저자 (2번째)' }).focus();
    await userEvent.keyboard('{Delete}');
    await userEvent.click(screen.getByRole('tab', { name: '기본' }));
    screen.getByRole('button', { name: '연도 (1번째)' }).focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(preview('일반 논문').startsWith('김영희·박철수')).toBe(true);
    expect(preview('학위논문').startsWith('2024')).toBe(true);
    expect(preview('학위논문')).not.toContain('이수민');
  });

  it('학위논문용 배열을 따로 만들 수 있다', async () => {
    await saveUserPreset(mine);
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: /연도 먼저/ }));
    await userEvent.click(screen.getByRole('tab', { name: '학위논문' }));
    expect(screen.getByText('학위논문도 기본 배열을 씁니다.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '학위논문용 따로 만들기' }));
    await userEvent.click(screen.getByRole('button', { name: '저자 넣기' }));
    expect(preview('학위논문')).toBe('2024 『도시 녹지가 기온에 미치는 영향』이수민.pdf');
    expect(preview('일반 논문')).toBe('2025 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」.pdf');
    await userEvent.click(screen.getByRole('button', { name: '학위논문용 지우기(기본 배열을 씀)' }));
    expect(screen.getByText('학위논문도 기본 배열을 씁니다.')).toBeTruthy();
    expect(preview('학위논문')).toBe('2024 『도시 녹지가 기온에 미치는 영향』.pdf');
  });

  it('저장하지 않고 다른 양식으로 가려 하면 먼저 묻는다(confirm 창 없이)', async () => {
    const confirmSpy = vi.fn();
    vi.stubGlobal('confirm', confirmSpy);
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    await userEvent.click(screen.getByRole('button', { name: /APA/ }));
    expect(screen.getByRole('alert').textContent).toContain('저장하지 않은 변경이 있습니다');
    await userEvent.click(screen.getByRole('button', { name: '계속 고치기' }));
    expect(screen.getByLabelText('이름')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /APA/ }));
    await userEvent.click(screen.getByRole('button', { name: '버리고 이동' }));
    expect(screen.queryByLabelText('이름')).toBeNull();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('저장 실패(상한)를 알린다', async () => {
    for (let i = 0; i < USER_PRESETS_MAX; i++) await saveUserPreset({ ...mine, name: `양식 ${i}` });
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toContain(`${USER_PRESETS_MAX}개까지`);
  });

  it('이름이 비면 저장하지 못한다고 알린다', async () => {
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    await userEvent.clear(screen.getByLabelText('이름'));
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toContain('이름(1~40자)');
  });

  it('양식 목록을 읽지 못하면 저장 오류를 알리고 편집 중인 내용을 유지한다', async () => {
    renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '새 양식' }));
    const name = screen.getByLabelText('이름') as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, '편집 중인 양식');
    vi.spyOn(storage, 'getItem').mockRejectedValueOnce(new Error('storage unavailable'));
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect((await screen.findByRole('alert')).textContent).toContain('저장하지 못했습니다');
    expect(name.value).toBe('편집 중인 양식');
  });

  it('목록에서 열어 본 양식과 활성 양식을 구분하고 확인한 뒤에만 바꾼다', async () => {
    const { onSettingsChange } = renderEditor();
    const list = within(screen.getByRole('navigation', { name: '양식 목록' }));
    await userEvent.click(list.getByText('APA 인용 양식'));
    expect(list.getByRole('button', { name: /기본 확장 양식 활성/ })).toBeTruthy();
    const toggle = screen.getByRole('switch', { name: '활성', checked: false });
    await userEvent.click(toggle);
    const dialog = screen.getByRole('dialog', { name: '논문 양식을 바꿀까요?' });
    expect(dialog.textContent).toContain('기본 확장 양식');
    expect(dialog.textContent).toContain('APA 인용 양식');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onSettingsChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: '활성화' }));
    expect(onSettingsChange).toHaveBeenCalledExactlyOnceWith({
      ...DEFAULT_SETTINGS,
      activePreset: { ...DEFAULT_SETTINGS.activePreset, paper: 'builtin:apa' },
    });
  });

  it('논문·보고서 각각 활성화, 쓰던 양식을 지우면 기본 양식으로 돌린다', async () => {
    const result = await saveUserPreset(mine);
    const id = result.ok ? result.preset.id : '';
    const { onSettingsChange } = renderEditor({
      ...DEFAULT_SETTINGS,
      activePreset: { paper: id, report: 'builtin:report-citation' },
    });
    // 쓰던 내 양식이 처음부터 열려 있다
    expect(((await screen.findByLabelText('이름')) as HTMLInputElement).value).toBe('연도 먼저');
    expect(screen.getByRole('switch', { name: '논문 활성', checked: true })).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: '보고서 활성', checked: false }));
    const dialog = screen.getByRole('dialog', { name: '보고서 양식을 바꿀까요?' });
    expect(dialog.textContent).toContain('참고문헌식');
    expect(dialog.textContent).toContain('연도 먼저');
    await userEvent.click(within(dialog).getByRole('button', { name: '활성화' }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, activePreset: { paper: id, report: id } });
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    await waitFor(() =>
      expect(onSettingsChange).toHaveBeenLastCalledWith({
        ...DEFAULT_SETTINGS,
        activePreset: { paper: 'builtin:default', report: 'builtin:report-citation' },
      }),
    );
    expect(await listUserPresets()).toEqual([]);
  });

  it('논문과 보고서에 모두 활성인 양식은 목록에 표시하고 삭제하면 둘 다 기본값으로 돌린다', async () => {
    const saved = await saveUserPreset(mine);
    if (!saved.ok) throw new Error('save failed');
    const settings = { ...DEFAULT_SETTINGS, activePreset: { paper: saved.preset.id, report: saved.preset.id } };
    const { onSettingsChange } = renderEditor(settings);
    const list = within(screen.getByRole('navigation', { name: '양식 목록' }));
    expect(await list.findByRole('button', { name: /연도 먼저 논문·보고서 활성/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    await waitFor(() => expect(onSettingsChange).toHaveBeenCalledWith(DEFAULT_SETTINGS));
    expect(await listUserPresets()).toEqual([]);
  });

  it('활성화하지 않은 양식을 삭제해도 현재 논문·보고서 양식은 바꾸지 않는다', async () => {
    const saved = await saveUserPreset(mine);
    if (!saved.ok) throw new Error('save failed');
    const { onSettingsChange } = renderEditor();
    const list = within(screen.getByRole('navigation', { name: '양식 목록' }));
    await userEvent.click(await list.findByText('연도 먼저'));
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    await waitFor(async () => expect(await listUserPresets()).toEqual([]));
    expect(onSettingsChange).not.toHaveBeenCalled();
    expect(await screen.findByText('지웠습니다.')).toBeTruthy();
  });

  it('보고서 전용 기본 양식에는 논문 종류 탭을 표시하지 않는다', async () => {
    renderEditor();
    const list = within(screen.getByRole('navigation', { name: '양식 목록' }));
    await userEvent.click(await list.findByRole('button', { name: /참고문헌식/ }));
    expect(screen.queryByRole('tab', { name: '학위논문' })).toBeNull();
    expect(preview('보고서')).toBeTruthy();
    expect(screen.queryByText('일반 논문')).toBeNull();
  });

  it('삭제 전 목록 조회에 실패하면 양식과 활성 설정을 유지하고 다시 삭제할 수 있다', async () => {
    const saved = await saveUserPreset(mine);
    if (!saved.ok) throw new Error('save failed');
    const settings = {
      ...DEFAULT_SETTINGS,
      activePreset: { ...DEFAULT_SETTINGS.activePreset, paper: saved.preset.id },
    };
    const { onSettingsChange } = renderEditor(settings);
    await screen.findByLabelText('이름');
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    vi.spyOn(storage, 'getItem').mockRejectedValueOnce(new Error('storage unavailable'));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    expect(await screen.findByText('양식을 지우지 못했습니다. 다시 시도해 주세요.')).toBeTruthy();
    expect((await listUserPresets()).map((preset) => preset.id)).toEqual([saved.preset.id]);
    expect(onSettingsChange).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    expect(await screen.findByText('지웠습니다.')).toBeTruthy();
    expect(await listUserPresets()).toEqual([]);
  });

  it('목록 삭제 후 저장소 항목 정리에 실패하면 삭제된 양식의 활성 설정을 바꾸고 따로 알린다', async () => {
    const saved = await saveUserPreset(mine);
    if (!saved.ok) throw new Error('save failed');
    const settings = {
      ...DEFAULT_SETTINGS,
      activePreset: { ...DEFAULT_SETTINGS.activePreset, paper: saved.preset.id },
    };
    const { onSettingsChange } = renderEditor(settings);
    await screen.findByLabelText('이름');
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    vi.spyOn(storage, 'removeItem').mockRejectedValueOnce(new Error('storage unavailable'));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '지우기' }));
    expect(await screen.findByText('양식은 삭제했지만 저장소의 남은 데이터를 정리하지 못했습니다.')).toBeTruthy();
    expect(await listUserPresets()).toEqual([]);
    expect(onSettingsChange).toHaveBeenCalledWith({
      ...settings,
      activePreset: { ...settings.activePreset, paper: 'builtin:default' },
    });
  });

  it('내보내기·가져오기', async () => {
    await saveUserPreset(mine);
    const { downloadFile } = renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '내보내기' }));
    const [filename, text] = downloadFile.mock.lastCall as [string, string];
    expect(filename).toBe('paper-rename-presets.json');
    expect(JSON.parse(text).presets).toHaveLength(1);
    const input = screen.getByLabelText('양식 파일 가져오기') as HTMLInputElement;
    await userEvent.upload(input, new File([text], 'presets.json', { type: 'application/json' }));
    expect(await screen.findByText('1개를 가져왔습니다.')).toBeTruthy();
    expect(await listUserPresets()).toHaveLength(2);
    await userEvent.upload(input, new File(['{"x":1}'], 'bad.json', { type: 'application/json' }));
    expect((await screen.findByRole('alert')).textContent).toContain('내보낸 양식 파일이 아닙니다');
  });

  it('가져오기 버튼은 파일 선택을 열고 선택을 취소하면 저장된 양식을 유지한다', async () => {
    await saveUserPreset(mine);
    renderEditor();
    const input = await screen.findByLabelText('양식 파일 가져오기');
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    await userEvent.click(screen.getByRole('button', { name: '가져오기' }));
    expect(click).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { files: [] } });
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['연도 먼저']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('실제 내보내기는 JSON 다운로드를 시작하고 사용한 임시 주소를 해제한다', async () => {
    await saveUserPreset(mine);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:presets-test');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('paper-rename-presets.json');
      expect(this.href).toBe('blob:presets-test');
    });
    render(<PresetEditor settings={DEFAULT_SETTINGS} onSettingsChange={vi.fn()} />);
    const button = await screen.findByRole('button', { name: '내보내기' });
    await waitFor(() => expect(button).not.toHaveProperty('disabled', true));
    vi.useFakeTimers();
    fireEvent.click(button);
    expect(create).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10000);
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:presets-test');
  });

  it('가져오기 도중 양식 개수 상한에 닿으면 저장한 수와 실패를 함께 알린다', async () => {
    for (let i = 0; i < USER_PRESETS_MAX - 1; i++) await saveUserPreset({ ...mine, name: `양식 ${i}` });
    renderEditor();
    const input = await screen.findByLabelText('양식 파일 가져오기');
    const json = exportPresetsJson([
      { ...mine, name: '마지막 양식' },
      { ...mine, name: '초과 양식' },
    ]);
    await userEvent.upload(input, new File([json], 'presets.json', { type: 'application/json' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('1개를 가져왔습니다');
    expect(alert.textContent).toContain(`${USER_PRESETS_MAX}개까지`);
    const saved = await listUserPresets();
    expect(saved).toHaveLength(USER_PRESETS_MAX);
    expect(saved.some((preset) => preset.name === '마지막 양식')).toBe(true);
    expect(saved.some((preset) => preset.name === '초과 양식')).toBe(false);
  });

  it('가져올 때 저장소 목록을 읽지 못하면 실패를 알리고 기존 양식을 보존한다', async () => {
    await saveUserPreset(mine);
    renderEditor();
    await screen.findByRole('button', { name: /연도 먼저/ });
    const input = screen.getByLabelText('양식 파일 가져오기');
    vi.spyOn(storage, 'getItem').mockRejectedValueOnce(new Error('storage unavailable'));
    await userEvent.upload(input, new File([exportPresetsJson([mine])], 'presets.json', { type: 'application/json' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('0개를 가져왔습니다');
    expect(alert.textContent).toContain('저장하지 못했습니다');
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['연도 먼저']);
  });

  it('가져올 파일을 읽지 못하면 실패를 알리고 기존 양식을 보존하며 재시도할 수 있다', async () => {
    await saveUserPreset(mine);
    renderEditor();
    await screen.findByRole('button', { name: /연도 먼저/ });
    const input = screen.getByLabelText('양식 파일 가져오기');
    const file = new File([exportPresetsJson([mine])], 'presets.json', { type: 'application/json' });
    vi.spyOn(file, 'text').mockRejectedValueOnce(new Error('file unavailable'));
    await userEvent.upload(input, file);
    expect((await screen.findByRole('alert')).textContent).toContain('파일을 읽지 못했습니다');
    expect((await listUserPresets()).map((preset) => preset.name)).toEqual(['연도 먼저']);
    await userEvent.upload(input, file);
    expect(await screen.findByText('1개를 가져왔습니다.')).toBeTruthy();
    expect(await listUserPresets()).toHaveLength(2);
  });

  it('손상되거나 너무 큰 양식 파일을 거절하고 저장된 양식은 유지한다', async () => {
    await saveUserPreset(mine);
    renderEditor();
    const input = (await screen.findByLabelText('양식 파일 가져오기')) as HTMLInputElement;
    await userEvent.upload(input, new File(['{broken'], 'broken.json', { type: 'application/json' }));
    expect((await screen.findByRole('alert')).textContent).toContain('JSON 파일이 아닙니다');
    await userEvent.upload(input, new File(['x'.repeat(1_048_577)], 'large.json', { type: 'application/json' }));
    expect((await screen.findByRole('alert')).textContent).toContain('파일이 너무 큽니다');
    expect(await listUserPresets()).toHaveLength(1);
  });

  it('가져온 양식 중 잘못된 항목을 건너뛰고 위치를 알린다', async () => {
    await saveUserPreset(mine);
    const { downloadFile } = renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: '내보내기' }));
    const original = JSON.parse(downloadFile.mock.lastCall![1] as string);
    original.presets.push({ name: '잘못된 양식' });
    await userEvent.upload(
      screen.getByLabelText('양식 파일 가져오기'),
      new File([JSON.stringify(original)], 'mixed.json', { type: 'application/json' }),
    );
    expect(await screen.findByText(/맞지 않는 1개는 건너뛰었습니다\(2번째\)/)).toBeTruthy();
    expect(await listUserPresets()).toHaveLength(2);
  });

  it('양식 활성화와 삭제를 취소하면 설정과 저장된 양식이 유지된다', async () => {
    const saved = await saveUserPreset(mine);
    if (!saved.ok) throw new Error('save failed');
    const { onSettingsChange } = renderEditor();
    await userEvent.click(await screen.findByRole('button', { name: /APA 인용 양식/ }));
    await userEvent.click(screen.getByRole('switch', { name: '활성', checked: false }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }));
    expect(onSettingsChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /연도 먼저/ }));
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await userEvent.click(within(screen.getByText('정말 지울까요?')).getByRole('button', { name: '취소' }));
    expect(await listUserPresets()).toHaveLength(1);
  });
});

describe('일반 설정', () => {
  function renderGeneral() {
    const onSettingsChange = vi.fn();
    render(<GeneralPanel settings={DEFAULT_SETTINGS} onSettingsChange={onSettingsChange} />);
    return { onSettingsChange };
  }

  it('파일명 길이: 범위 밖이면 알리고 저장하지 않는다, 맞으면 칸을 벗어날 때 저장한다', async () => {
    const { onSettingsChange } = renderGeneral();
    const input = screen.getByLabelText('파일 이름 최대 길이(글자)');
    await userEvent.clear(input);
    await userEvent.type(input, '20');
    await userEvent.tab();
    expect(screen.getByText('40~240 사이의 정수로 적어 주세요.')).toBeTruthy();
    expect(onSettingsChange).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, '120');
    await userEvent.tab();
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, maxFilenameLength: 120 });
  });

  it('폴더·Crossref·켜짐·테마', async () => {
    const { onSettingsChange } = renderGeneral();
    await userEvent.type(screen.getByLabelText('논문 저장 폴더(다운로드 폴더 안)'), '  논문/{{year} {Enter}');
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, downloadFolder: '논문/{year}' });
    await userEvent.click(screen.getByLabelText(/Crossref에서 빠진 서지를 채우기/));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, useCrossref: true });
    await userEvent.click(screen.getByRole('switch', { name: '보고서 파일명 자동 변경' }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, enabled: { paper: true, report: false } });
    await userEvent.click(screen.getByLabelText('어둡게'));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, theme: 'dark' });
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  it('파일명 길이는 Enter로 저장하고 논문 자동 변경도 끌 수 있다', async () => {
    const { onSettingsChange } = renderGeneral();
    const input = screen.getByLabelText('파일 이름 최대 길이(글자)');
    await userEvent.clear(input);
    await userEvent.type(input, '100{Enter}');
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, maxFilenameLength: 100 });
    await userEvent.click(screen.getByRole('switch', { name: '논문 파일명 자동 변경' }));
    expect(onSettingsChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, enabled: { paper: false, report: true } });
  });
});

describe('옵션 페이지 전체', () => {
  it('다섯 탭(5.10: AI, 6.2: 폴더 정리)이 있고, 일반 탭의 변경이 통합 설정에 저장된다', async () => {
    render(<OptionsApp />);
    expect(
      within(await screen.findByRole('tablist', { name: '설정' }))
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual(['양식', '일반', 'AI', '폴더 정리', '사이트']);
    await userEvent.click(screen.getByRole('tab', { name: '일반' }));
    await userEvent.click(screen.getByLabelText(/Crossref에서 빠진 서지를 채우기/));
    await waitFor(async () => expect((await readSettings()).useCrossref).toBe(true));
  });

  it('사이트 탭: 주소를 허용하면 허용 목록에 생긴다', async () => {
    render(<OptionsApp />);
    await userEvent.click(await screen.findByRole('tab', { name: '사이트' }));
    await userEvent.type(await screen.findByLabelText('주소'), 'journal.example.org');
    await userEvent.click(screen.getByRole('button', { name: '이 사이트 허용' }));
    expect(await screen.findByText('journal.example.org')).toBeTruthy();
  });

  it('사이트 탭: 주소를 적어 허용하는 칸, 잘못된 주소는 알린다', async () => {
    render(<OptionsApp />);
    await userEvent.click(await screen.findByRole('tab', { name: '사이트' }));
    await userEvent.type(await screen.findByLabelText('주소'), 'http://localhost:8080');
    await userEvent.click(screen.getByRole('button', { name: '이 사이트 허용' }));
    expect(await screen.findByText(/포트가 붙은 주소/)).toBeTruthy();
    expect(screen.getByText('사이트 목록')).toBeTruthy();
  });
});

it('양식에 외부 링크를 놓아도 브라우저가 링크로 이동하거나 칩이 바뀌지 않는다', async () => {
  renderEditor();
  await userEvent.click(await screen.findByRole('button', { name: '복사해서 편집' }));
  const chip = document.querySelector('[data-path="0"]')!;
  const before = preview('일반 논문');
  const dataTransfer = new DataTransfer();
  dataTransfer.setData('text/uri-list', 'https://example.org/');
  for (const target of [chip, chip.closest('div')!]) {
    expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
    expect(fireEvent.drop(target, { dataTransfer })).toBe(false);
  }
  expect(preview('일반 논문')).toBe(before);
});

it('화면을 연 뒤 동기화된 양식과 이름 변경을 반영하고 편집 중인 초안은 유지한다', async () => {
  renderEditor();
  await screen.findByText('내 양식 (0/50)');
  const first = await saveUserPreset(mine);
  if (!first.ok) throw Error(first.reason);
  await userEvent.click(await screen.findByRole('button', { name: /연도 먼저/ }));
  await saveUserPreset({ ...first.preset, name: '동기화한 이름' });
  await screen.findByDisplayValue('동기화한 이름');
  const input = screen.getByLabelText('이름');
  await userEvent.type(input, ' 편집중');
  await saveUserPreset({ ...first.preset, name: '다른 기기' });
  await screen.findByRole('button', { name: /다른 기기/ });
  expect(screen.getByDisplayValue('동기화한 이름 편집중')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: '되돌리기' }));
  expect(screen.getByDisplayValue('다른 기기')).toBeTruthy();
});

it.each([
  ['#sites', '사이트'],
  ['#general', '일반'],
  ['#ai', 'AI'],
  ['#library', '폴더 정리'],
  ['#unknown', '양식'],
])('설정 주소 %s로 열면 %s 탭을 선택한다', async (hash, selected) => {
  location.hash = hash;
  try {
    render(<OptionsApp />);
    expect(await screen.findByRole('tab', { name: selected, selected: true })).toBeTruthy();
  } finally {
    location.hash = '';
  }
});

it('초기 설정 확인 중 화면을 닫으면 늦은 응답으로 설정 탭을 열지 않는다', async () => {
  const pending = Promise.withResolvers<Settings>();
  vi.spyOn(storage, 'getItem').mockReturnValueOnce(pending.promise);
  const getValue = vi.spyOn(settingsItem, 'getValue');
  const view = render(<OptionsApp />);
  expect(screen.getByText('불러오는 중…')).toBeTruthy();
  const callsBeforeClosing = getValue.mock.calls.length;
  view.unmount();
  await act(async () => pending.resolve(DEFAULT_SETTINGS));
  expect(getValue).toHaveBeenCalledTimes(callsBeforeClosing);
});
