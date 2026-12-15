// 5.10(PLAN.md 11.9): 옵션의 AI 탭. 첫 연결 순서(권한 요청이 맨 처음 → 잠금 암호 설정 → 키 저장 → 설정 저장),
// 키 칸은 저장 뒤 비우고 화면에 키 문자열이 남지 않는다, 잠금 풀기, 초기화는 두 단계 확인, 호환 서버 주소 검사,
// 이유 문구, 영어 화면.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LLM_CONFIG } from '../../core/llm/llm-config';
import type { UsageStatus } from '../../core/llm/usage/ledger';
import { DEFAULT_USAGE_SETTINGS } from '../../core/llm/usage/limits';
import { COMPATIBLE_PLACEHOLDER, type VaultStatus } from '../../core/vault/vault';
import type { AiApi, AiResult, AiState } from './ai-api';
import { AiPanel } from './AiPanel';
import { UsageLimitsSection } from './UsageLimitsSection';
import { formatTime } from '../llm/usage';
import { useUiLanguage } from '../../../tests/helpers/fake-i18n';
import { t } from '../i18n';

afterEach(cleanup);

const KEY = 'sk-UI-TEST-0123456789abcdef';

const ZERO = { calls: 0, input: 0, output: 0, cache: 0 };
const idleUsage = (): UsageStatus => ({
  settings: DEFAULT_USAGE_SETTINGS,
  totals: { hour: { ...ZERO }, day: { ...ZERO } },
  byProvider: {},
  block: null,
});

function fakeApi(initial: Partial<VaultStatus> = {}, overrides: Partial<AiApi> = {}) {
  const order: string[] = [];
  let vault: VaultStatus = { exists: false, unlocked: false, items: {}, ...initial };
  let config = { ...DEFAULT_LLM_CONFIG };
  const api = {
    state: vi.fn(async (): Promise<AiState> => ({ vault, config })),
    requestPermission: vi.fn((origin: string) => {
      order.push(`permission:${origin}`);
      return Promise.resolve(true);
    }),
    setup: vi.fn(async () => {
      order.push('setup');
      vault = { ...vault, exists: true, unlocked: true };
      return { ok: true as const };
    }),
    unlock: vi.fn(async (password: string) => {
      order.push('unlock');
      if (password !== 'Correct-Horse-9') return { ok: false as const, reason: 'wrong-password' };
      vault = { ...vault, unlocked: true };
      return { ok: true as const };
    }),
    lock: vi.fn(async () => {
      vault = { ...vault, unlocked: false };
      return { ok: true as const };
    }),
    changePassword: vi.fn(async () => ({ ok: true as const })),
    reset: vi.fn(async () => {
      order.push('reset');
      vault = { exists: false, unlocked: false, items: {} };
      return { ok: true as const };
    }),
    setKey: vi.fn(async (provider: string, apiKey: string) => {
      order.push(`setKey:${provider}`);
      vault = {
        ...vault,
        items: { ...vault.items, [provider]: { last4: apiKey.slice(-4), origin: 'https://api.openai.com' } },
      };
      return { ok: true as const };
    }),
    removeKey: vi.fn(async () => ({ ok: true as const })),
    saveConfig: vi.fn(async (patch: Record<string, unknown>) => {
      order.push('saveConfig');
      config = {
        ...config,
        ...(typeof patch.preferExternal === 'boolean' ? { preferExternal: patch.preferExternal } : {}),
        ...(patch.activeExternal !== undefined ? { activeExternal: patch.activeExternal as never } : {}),
      };
      return { ok: true as const };
    }),
    setAutoLock: vi.fn(async () => ({ ok: true as const })),
    testConnection: vi.fn(async () => ({ ok: false as const, reason: 'auth-failed' })),
    usageStatus: vi.fn(async () => idleUsage()),
    saveUsage: vi.fn(async () => ({ ok: true as const })),
    clearUsage: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  } satisfies AiApi;
  return { api, order };
}

async function chooseOpenai() {
  await userEvent.selectOptions(await screen.findByLabelText('제공자'), 'openai');
  await userEvent.type(screen.getByLabelText('모델 ID'), 'test-model');
}

describe('AI 탭(5.10)', () => {
  it('잠금 응답에 실패 사유가 없어도 일반 오류를 알리고 키를 보존한다', async () => {
    const origin = 'https://api.openai.com';
    const { api } = fakeApi(
      { exists: true, unlocked: true, items: { openai: { origin, last4: '1234' } } },
      { lock: vi.fn(async () => ({ ok: false }) as AiResult) },
    );
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '지금 잠그기' }));
    expect(await screen.findByText(t('llm.reason.error'))).toBeTruthy();
    expect(api.lock).toHaveBeenCalledOnce();
    expect(api.removeKey).not.toHaveBeenCalled();
    expect(api.reset).not.toHaveBeenCalled();
  });

  it('설정을 읽는 동안 화면을 닫으면 늦은 결과로 키나 권한을 변경하지 않는다', async () => {
    const pending = Promise.withResolvers<AiState | null>();
    const { api } = fakeApi({}, { state: vi.fn(() => pending.promise) });
    const view = render(<AiPanel api={api} />);
    view.unmount();
    await act(async () =>
      pending.resolve({
        vault: { exists: true, unlocked: true, items: {} },
        config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'test-model' } },
      }),
    );
    expect(api.requestPermission).not.toHaveBeenCalled();
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('AI 설정 상태를 읽지 못하면 외부 모델 우선 설정을 바꾸지 않는다', async () => {
    const { api } = fakeApi({}, { state: vi.fn(async () => null) });
    render(<AiPanel api={api} />);
    await waitFor(() => expect(api.state).toHaveBeenCalled());
    const summary = screen.getByText('외부 AI 설정 (선택 사항)');
    if (!summary.closest('details')?.open) await userEvent.click(summary);
    const preferExternal = screen.getByRole('checkbox', { name: /외부 모델 우선/ });
    expect(preferExternal).toHaveProperty('disabled', true);
    expect(api.saveConfig).not.toHaveBeenCalled();
    expect(api.setKey).not.toHaveBeenCalled();
  });

  it('보관소 생성에 실패하면 키나 연결 설정을 저장하지 않는다', async () => {
    const { api } = fakeApi({}, { setup: vi.fn(async () => ({ ok: false as const, reason: 'error' })) });
    render(<AiPanel api={api} />);
    await chooseOpenai();
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'Correct-Horse-9');
    await userEvent.type(screen.getByLabelText('잠금 암호 확인'), 'Correct-Horse-9');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('llm.reason.error'))).toBeTruthy();
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('키 저장이 실패하면 제공자 연결 설정을 바꾸지 않는다', async () => {
    const { api } = fakeApi(
      { exists: true, unlocked: true },
      { setKey: vi.fn(async () => ({ ok: false as const, reason: 'error' })) },
    );
    render(<AiPanel api={api} />);
    await chooseOpenai();
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('llm.reason.error'))).toBeTruthy();
    expect(api.setKey).toHaveBeenCalledOnce();
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('모델 ID가 없거나 보관소가 잠겨 있으면 권한을 요청하지 않는다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: false });
    render(<AiPanel api={api} />);
    await userEvent.selectOptions(await screen.findByLabelText('제공자'), 'openai');
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('options.ai.reasonBadModel'))).toBeTruthy();
    await userEvent.type(screen.getByLabelText('모델 ID'), 'test-model');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('options.ai.reasonLocked'))).toBeTruthy();
    expect(api.requestPermission).not.toHaveBeenCalled();
    expect(api.setKey).not.toHaveBeenCalled();
  });

  it('저장된 키가 없고 키 칸이 비어 있으면 권한 요청이나 저장을 하지 않는다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true });
    render(<AiPanel api={api} />);
    await chooseOpenai();
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('options.ai.reasonNoKey'))).toBeTruthy();
    expect(api.requestPermission).not.toHaveBeenCalled();
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('연결 설정 저장에 실패하면 성공으로 알리지 않고 키 입력을 유지한다', async () => {
    const { api } = fakeApi(
      { exists: true, unlocked: true },
      { saveConfig: vi.fn(async () => ({ ok: false as const, reason: 'error' })) },
    );
    render(<AiPanel api={api} />);
    await chooseOpenai();
    const key = screen.getByLabelText(/^API 키/) as HTMLInputElement;
    await userEvent.type(key, KEY);
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('llm.reason.error'))).toBeTruthy();
    expect(key.value).toBe(KEY);
    expect(screen.queryByText(t('options.ai.connected'))).toBeNull();
  });

  it('잠금 암호 변경에 실패하면 변경 화면을 유지한다', async () => {
    const { api } = fakeApi(
      { exists: true, unlocked: true },
      { changePassword: vi.fn(async () => ({ ok: false as const, reason: 'wrong-password' })) },
    );
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '잠금 암호 바꾸기' }));
    await userEvent.type(screen.getByLabelText('지금 암호'), 'Wrong-Password-123');
    await userEvent.type(screen.getByLabelText('새 암호'), 'New-Password-123');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText(t('options.ai.reasonWrongPassword'))).toBeTruthy();
    expect(screen.getByLabelText('지금 암호')).toBeTruthy();
    expect(screen.getByLabelText('새 암호')).toBeTruthy();
  });

  it('외부 자동 보완을 직접 켜면 그 설정만 저장한다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('checkbox', { name: /외부 AI로 제목·저자 자동 보완/ }));
    expect(api.saveConfig).toHaveBeenCalledWith({ autoEnrichExternal: true });
  });
  it('잠금 암호를 바꾸고 입력값을 지운 뒤 보관소를 잠근다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true });
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '잠금 암호 바꾸기' }));
    await userEvent.type(screen.getByLabelText('지금 암호'), 'Old-Password-123');
    await userEvent.type(screen.getByLabelText('새 암호'), 'New-Password-123');
    await userEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(api.changePassword).toHaveBeenCalledWith('Old-Password-123', 'New-Password-123');
    expect(await screen.findByText('잠금 암호를 바꿨습니다.')).toBeTruthy();
    expect(screen.queryByLabelText('지금 암호')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '지금 잠그기' }));
    expect(await screen.findByText('잠겨 있습니다. 외부 AI 모델을 쓰려면 잠금을 푸세요.')).toBeTruthy();
    expect(api.lock).toHaveBeenCalledOnce();
  });

  it('접근 권한이 거절되면 키와 설정을 저장하지 않는다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true }, { requestPermission: vi.fn(async () => false) });
    render(<AiPanel api={api} />);
    await chooseOpenai();
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText('제공자 주소에 접근할 권한을 받지 못했습니다.')).toBeTruthy();
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('보관소 초기화를 취소하면 저장된 키를 지우지 않는다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true });
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '보관소 초기화' }));
    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(api.reset).not.toHaveBeenCalled();
    expect(screen.queryByText('저장한 키와 잠금 암호를 모두 지웁니다. 되돌릴 수 없습니다.')).toBeNull();
  });

  it('선택한 제공자의 저장된 키를 지우는 요청을 전달한다', async () => {
    const { api } = fakeApi({
      exists: true,
      unlocked: true,
      items: { openai: { origin: 'https://api.openai.com', last4: 'cdef' } },
    });
    render(<AiPanel api={api} />);
    await userEvent.selectOptions(await screen.findByLabelText('제공자'), 'openai');
    await userEvent.click(await screen.findByRole('button', { name: '키 지우기' }));
    expect(api.removeKey).toHaveBeenCalledWith('openai');
    expect(await screen.findByText('키를 지웠습니다.')).toBeTruthy();
  });
  it('제공자를 바꾸면 해당 모델만 불러오고 입력 중인 키를 넘기지 않는다', async () => {
    const { api } = fakeApi();
    vi.mocked(api.state).mockResolvedValue({
      vault: { exists: true, unlocked: true, items: {} },
      config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'google', models: { google: 'gemini-test' } },
    });
    render(<AiPanel api={api} />);
    await screen.findByDisplayValue('gemini-test');
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.selectOptions(screen.getByLabelText('제공자'), 'anthropic');
    expect((screen.getByLabelText('모델 ID') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^API 키/) as HTMLInputElement).value).toBe('');
    await userEvent.selectOptions(screen.getByLabelText('제공자'), 'google');
    expect((screen.getByLabelText('모델 ID') as HTMLInputElement).value).toBe('gemini-test');
    await userEvent.selectOptions(screen.getByLabelText('제공자'), '');
    expect(screen.queryByLabelText('모델 ID')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('제공자'), 'anthropic');
    expect((screen.getByLabelText('모델 ID') as HTMLInputElement).value).toBe('');
  });

  it('내장 모델 사용 가능 시 외부 연결을 접고 외부 우선만 선택할 수 있다', async () => {
    vi.stubGlobal('LanguageModel', { availability: async () => 'available' });
    try {
      const { api } = fakeApi();
      render(<AiPanel api={api} />);
      await screen.findByText(/내장 모델을 권장/);
      const summary = screen.getByText('외부 AI 설정 (선택 사항)');
      expect(summary.closest('details')?.open).toBe(false);
      await userEvent.click(summary);
      await userEvent.click(screen.getByRole('checkbox', { name: /외부 모델 우선/ }));
      expect(api.saveConfig).toHaveBeenCalledWith({ preferExternal: true });
      await screen.findByText(/외부 모델을 먼저/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('처음 연결: 권한 요청이 맨 처음, 그다음 잠금 암호 설정 → 키 저장 → 설정 저장, 키 칸은 비우고 화면에 키가 없다', async () => {
    const { api, order } = fakeApi();
    render(<AiPanel api={api} />);
    await chooseOpenai();
    const key = screen.getByLabelText(/^API 키/) as HTMLInputElement;
    expect(key.type).toBe('password');
    expect(key.autocomplete).toBe('new-password');
    await userEvent.type(key, KEY);
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'Correct-Horse-9');
    await userEvent.type(screen.getByLabelText('잠금 암호 확인'), 'Correct-Horse-9');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText('연결 설정을 저장했습니다.')).toBeTruthy();
    expect(order).toEqual(['permission:https://api.openai.com', 'setup', 'setKey:openai', 'saveConfig']);
    expect(api.setKey).toHaveBeenCalledWith('openai', KEY, undefined);
    expect(key.value).toBe('');
    expect(document.body.textContent).not.toContain(KEY);
    expect([...document.querySelectorAll('input')].map((input) => input.value)).not.toContain(KEY);
    expect(await screen.findByText(/저장된 키: ••••cdef/)).toBeTruthy();
  });

  it('권한 요청은 다른 일을 기다리지 않고 클릭에서 바로 부른다(설정이 끝나지 않아도)', async () => {
    const { api } = fakeApi({}, { setup: vi.fn(() => new Promise<never>(() => {})) });
    render(<AiPanel api={api} />);
    await chooseOpenai();
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'Correct-Horse-9');
    await userEvent.type(screen.getByLabelText('잠금 암호 확인'), 'Correct-Horse-9');
    fireEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(api.requestPermission).toHaveBeenCalledTimes(1);
  });

  it('입력이 틀리면 권한을 묻지 않는다: 기준에 못 미치는·다른 암호, 키 없음, 호환 서버의 http 주소', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    await chooseOpenai();
    await userEvent.type(screen.getByLabelText(/^API 키/), KEY);
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'short');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    const weakText = '잠금 암호는 12자 이상이고 영문 소문자·대문자·숫자·특수문자를 모두 넣어야 합니다.';
    expect(await screen.findByText(weakText)).toBeTruthy();
    // 길어도 대문자가 없으면 거부(확인 칸까지 같아도 권한을 묻지 않는다: 마지막 검사)
    await userEvent.clear(screen.getByLabelText('잠금 암호'));
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'long-enough-no-upper-1');
    await userEvent.type(screen.getByLabelText('잠금 암호 확인'), 'long-enough-no-upper-1');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(weakText)).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('잠금 암호'));
    await userEvent.clear(screen.getByLabelText('잠금 암호 확인'));
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'Long-Enough-123');
    await userEvent.type(screen.getByLabelText('잠금 암호 확인'), 'different one');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText('두 잠금 암호가 다릅니다.')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('제공자'), 'openai_compatible');
    expect((screen.getByRole('checkbox', { name: /추론 끄기/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/이 설정을 반대로 바꾸고/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/^서버 주소/), 'http://llm.example.org/v1');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText('서버 주소는 https이거나 이 기기의 http 주소여야 합니다.')).toBeTruthy();
    expect(api.requestPermission).not.toHaveBeenCalled();
  });

  it('접근 권한만 복구할 때는 잠금을 풀거나 키와 연결 설정을 다시 저장하지 않는다', async () => {
    const origin = 'https://api.openai.com';
    let granted = false;
    const { api } = fakeApi(
      {},
      {
        state: async () => ({
          vault: { exists: true, unlocked: false, items: { openai: { origin, last4: '1234' } } },
          config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai' },
          permission: { origin, granted },
        }),
        requestPermission: vi.fn(async () => {
          granted = true;
          return true;
        }),
      },
    );
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '접근 다시 허용' }));
    await waitFor(() => expect(screen.queryByText('접근 다시 허용')).toBeNull());
    expect(api.requestPermission).toHaveBeenCalledWith(origin);
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).not.toHaveBeenCalled();
    expect(api.unlock).not.toHaveBeenCalled();
    expect(api.testConnection).not.toHaveBeenCalled();
  });

  it('접근 복구 요청이 거절되면 키를 건드리지 않고 다시 허용할 수 있다', async () => {
    const origin = 'https://api.openai.com';
    const state: AiState = {
      vault: { exists: true, unlocked: false, items: { openai: { origin, last4: '1234' } } },
      config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'test' } },
      permission: { origin, granted: false },
    };
    const { api } = fakeApi({}, { state: vi.fn(async () => state), requestPermission: vi.fn(async () => false) });
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '접근 다시 허용' }));
    expect(await screen.findByText(t('options.ai.reasonNoPermission'))).toBeTruthy();
    expect(screen.getByRole('button', { name: '접근 다시 허용' })).not.toHaveProperty('disabled', true);
    expect(api.requestPermission).toHaveBeenCalledExactlyOnceWith(origin);
    expect(api.unlock).not.toHaveBeenCalled();
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).not.toHaveBeenCalled();
  });

  it('이미 허용된 주소의 저장된 키를 재사용해 권한 요청 없이 모델 설정만 바꾼다', async () => {
    const origin = 'https://api.openai.com';
    const { api } = fakeApi();
    vi.mocked(api.state).mockResolvedValue({
      vault: { exists: true, unlocked: true, items: { openai: { origin, last4: '1234' } } },
      config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'existing-model' } },
      permission: { origin, granted: true },
    });
    render(<AiPanel api={api} />);
    const model = (await screen.findByDisplayValue('existing-model')) as HTMLInputElement;
    await userEvent.clear(model);
    await userEvent.type(model, 'new-model');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('options.ai.connected'))).toBeTruthy();
    expect(api.requestPermission).not.toHaveBeenCalled();
    expect(api.setKey).not.toHaveBeenCalled();
    expect(api.saveConfig).toHaveBeenCalledWith({
      activeExternal: 'openai',
      model: { provider: 'openai', id: 'new-model' },
    });
  });

  it('키가 필요 없는 로컬 호환 서버는 자리 표시 키로 연결한다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true });
    render(<AiPanel api={api} />);
    await userEvent.selectOptions(await screen.findByLabelText('제공자'), 'openai_compatible');
    await userEvent.type(screen.getByLabelText('모델 ID'), 'local-model');
    await userEvent.type(screen.getByLabelText(/^서버 주소/), 'http://localhost:11434/v1');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText(t('options.ai.connected'))).toBeTruthy();
    expect(api.setKey).toHaveBeenCalledWith('openai_compatible', COMPATIBLE_PLACEHOLDER, 'http://localhost:11434/v1');
  });

  it('연결 시험에서 권한이 사라졌으면 상태를 다시 읽어 권한 복구를 안내한다', async () => {
    const origin = 'https://api.openai.com';
    const state: AiState = {
      vault: { exists: true, unlocked: true, items: { openai: { origin, last4: '1234' } } },
      config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'test' } },
      permission: { origin, granted: true },
    };
    const { api } = fakeApi();
    vi.mocked(api.state)
      .mockResolvedValueOnce(state)
      .mockResolvedValue({ ...state, permission: { origin, granted: false } });
    vi.mocked(api.testConnection).mockResolvedValue({ ok: false, reason: 'no-permission' });
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '연결 시험' }));
    expect(await screen.findByRole('button', { name: '접근 다시 허용' })).toBeTruthy();
    expect(api.state).toHaveBeenCalledTimes(2);
    expect(api.requestPermission).not.toHaveBeenCalled();
  });

  it('잠겨 있으면 잠금 풀기, 틀린 암호는 이유를 보인다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: false });
    render(<AiPanel api={api} />);
    expect(await screen.findByText('잠겨 있습니다. 외부 AI 모델을 쓰려면 잠금을 푸세요.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'wrong');
    await userEvent.keyboard('{Enter}');
    expect(api.unlock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('잠금 암호가 맞지 않습니다.')).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('잠금 암호'));
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'Correct-Horse-9');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀기' }));
    expect(api.unlock).toHaveBeenCalledTimes(2);
    expect(api.unlock).toHaveBeenLastCalledWith('Correct-Horse-9');
    expect(await screen.findByText('잠금이 풀려 있습니다.')).toBeTruthy();
    expect(api.requestPermission).not.toHaveBeenCalled();
    expect(screen.queryByText('접근 다시 허용')).toBeNull();
    expect(screen.getByText(/자동 잠금은 5분/)).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText(/쓰지 않으면 자동으로 잠그기/), '5');
    expect(api.setAutoLock).toHaveBeenCalledWith(5);
  });

  it('빈 암호나 잠금 해제 진행 중 제출은 보관소에 추가 요청을 보내지 않는다', async () => {
    const pending = Promise.withResolvers<{ ok: true }>();
    const { api } = fakeApi({ exists: true, unlocked: false }, { unlock: vi.fn(() => pending.promise) });
    render(<AiPanel api={api} />);
    const input = (await screen.findByLabelText('잠금 암호')) as HTMLInputElement;
    const form = input.closest('form');
    if (!form) throw new Error('unlock form missing');
    fireEvent.submit(form);
    expect(api.unlock).not.toHaveBeenCalled();
    await userEvent.type(input, 'correct');
    fireEvent.submit(form);
    expect(api.unlock).toHaveBeenCalledExactlyOnceWith('correct');
    fireEvent.submit(form);
    expect(api.unlock).toHaveBeenCalledOnce();
    await act(async () => pending.resolve({ ok: true }));
  });

  it('초기화는 두 단계로만, 연결 시험 실패는 이유를 보인다', async () => {
    const { api, order } = fakeApi({ exists: true, unlocked: true });
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '보관소 초기화' }));
    expect(order).not.toContain('reset');
    expect(screen.getByText('저장한 키와 잠금 암호를 모두 지웁니다. 되돌릴 수 없습니다.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await waitFor(() => expect(order).toContain('reset'));
    const notice = await screen.findByText('보관소를 초기화했습니다.');
    expect(notice.closest('details')?.open).toBe(true);
    cleanup();
    const configured = fakeApi({ exists: true, unlocked: true });
    vi.mocked(configured.api.state).mockResolvedValue({
      vault: { exists: true, unlocked: true, items: { openai: { last4: 'abcd', origin: 'https://api.openai.com' } } },
      config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'test-model' } },
    });
    render(<AiPanel api={configured.api} />);
    await userEvent.click(await screen.findByRole('button', { name: '연결 시험' }));
    expect(await screen.findByText(/API 키가 만료되거나 폐기.*저장하고 연결/)).toBeTruthy();
  });

  it('자동 보강 안내에 시간당 상한이 들어가고, 영어 화면에 한글이 없다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    expect(await screen.findByText(/시간당 외부 10회, 내장 30회/)).toBeTruthy();
    cleanup();
    useUiLanguage('en');
    const english = fakeApi({ exists: true });
    render(<AiPanel api={english.api} />);
    await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'openai_compatible');
    const text = document.body.textContent ?? '';
    expect(text.split('\n').filter((line) => /[가-힣]/.test(line))).toEqual([]);
    useUiLanguage('ko');
  });
});

describe('이유 문구(6.6b)', () => {
  it('사용 한도(quota)는 연결 실패가 아니라 한도 안내로 보인다', async () => {
    const { aiReasonMessage } = await import('./AiPanel');
    expect(aiReasonMessage('quota')).toContain('사용 한도에 닿아 보내지 않았습니다');
    expect(aiReasonMessage('unknown-thing')).toBe(aiReasonMessage('error'));
  });
});

describe('사용 한도(6.6b)', () => {
  const section = async () => {
    const found = await screen.findByRole('heading', { name: '외부 AI 사용 한도' });
    return found.closest('section') as HTMLElement;
  };
  const limit = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

  it('24시간 제한 없음은 빈 칸으로 표시하고 그대로 저장한다', async () => {
    const usage = idleUsage();
    usage.settings = structuredClone(usage.settings);
    usage.settings.limits.input.day = null;
    const { api } = fakeApi({}, { usageStatus: vi.fn(async () => usage) });
    render(<AiPanel api={api} />);
    await waitFor(() => expect(limit('최근 24시간 입력 토큰 한도').value).toBe(''));
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    expect(api.saveUsage).toHaveBeenCalledWith(usage.settings);
  });

  it('사용 기록 삭제 확인을 취소하면 기록을 지우지 않는다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    const box = await section();
    await userEvent.click(await within(box).findByRole('button', { name: '사용 기록 지우기' }));
    await userEvent.click(within(box).getByRole('button', { name: '취소' }));
    expect(api.clearUsage).not.toHaveBeenCalled();
    expect(within(box).queryByText(/한도를 처음부터 다시 셉니다/)).toBeNull();
    expect(within(box).getByRole('button', { name: '사용 기록 지우기' })).toBeTruthy();
  });

  it('늦게 도착한 이전 사용량 조회가 최신 사용량을 덮지 않는다', async () => {
    const old = Promise.withResolvers<UsageStatus | null>();
    const recent = idleUsage();
    recent.totals.hour.calls = 7;
    const api = {
      usageStatus: vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(recent),
      saveUsage: vi.fn(),
      clearUsage: vi.fn(),
    };
    const props = { api, providerLabel: (provider: string) => provider };
    const view = render(<UsageLimitsSection {...props} revision={0} />);
    view.rerender(<UsageLimitsSection {...props} revision={1} />);
    await waitFor(() => expect(document.querySelector('[data-metric="calls"]')?.textContent).toContain('7 사용'));
    await act(async () => old.resolve(idleUsage()));
    expect(document.querySelector('[data-metric="calls"]')?.textContent).toContain('7 사용');
  });

  it('한도 저장 중에 새로 입력한 값은 저장 완료와 재조회 후에도 유지한다', async () => {
    const pending = Promise.withResolvers<{ ok: true }>();
    const api = {
      usageStatus: vi.fn().mockResolvedValue(idleUsage()),
      saveUsage: vi.fn(() => pending.promise),
      clearUsage: vi.fn(),
    };
    render(<UsageLimitsSection api={api} revision={0} providerLabel={(provider) => provider} />);
    const input = await screen.findByLabelText('최근 1시간 호출 수 한도');
    fireEvent.change(input, { target: { value: '20' } });
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    fireEvent.change(input, { target: { value: '25' } });
    await act(async () => pending.resolve({ ok: true }));
    expect((input as HTMLInputElement).value).toBe('25');
    expect(api.saveUsage).toHaveBeenCalledWith(
      expect.objectContaining({ limits: expect.objectContaining({ calls: { hour: 20, day: expect.any(Number) } }) }),
    );
  });

  it('저장 후 늦은 재조회가 화면 복귀 후의 최신 사용량을 덮지 않는다', async () => {
    const old = Promise.withResolvers<UsageStatus | null>();
    const recent = idleUsage();
    recent.totals.hour.calls = 7;
    const api = {
      usageStatus: vi
        .fn()
        .mockResolvedValueOnce(idleUsage())
        .mockReturnValueOnce(old.promise)
        .mockResolvedValue(recent),
      saveUsage: vi.fn().mockResolvedValue({ ok: true }),
      clearUsage: vi.fn(),
    };
    const props = { api, providerLabel: (provider: string) => provider };
    const view = render(<UsageLimitsSection {...props} revision={0} />);
    await screen.findByLabelText('최근 1시간 호출 수 한도');
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    await waitFor(() => expect(api.usageStatus).toHaveBeenCalledTimes(2));
    view.rerender(<UsageLimitsSection {...props} revision={1} />);
    await waitFor(() => expect(document.querySelector('[data-metric="calls"]')?.textContent).toContain('7 사용'));
    await act(async () => old.resolve(idleUsage()));
    expect(document.querySelector('[data-metric="calls"]')?.textContent).toContain('7 사용');
  });

  it('호환 서버에 저장한 추론 끄기 설정을 읽고 해제할 수 있다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true });
    vi.mocked(api.state).mockResolvedValue({
      vault: {
        exists: true,
        unlocked: true,
        items: { openai_compatible: { last4: '', origin: 'http://localhost:1234' } },
      },
      config: {
        ...DEFAULT_LLM_CONFIG,
        activeExternal: 'openai_compatible',
        models: { openai_compatible: 'test' },
        compatibleBaseUrl: 'http://localhost:1234/v1',
        compatibleDisableReasoning: true,
      },
    });
    render(<AiPanel api={api} />);
    const toggle = await screen.findByRole('checkbox', { name: /추론 끄기/ });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({ compatibleDisableReasoning: false }));
    expect(api.setKey).not.toHaveBeenCalled();
  });

  it('연결 시험 후 한도 초안을 보존하면서 사용량을 갱신한다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: true });
    vi.mocked(api.state).mockResolvedValue({
      vault: {
        exists: true,
        unlocked: true,
        items: { openai_compatible: { last4: '', origin: 'http://localhost:11434' } },
      },
      config: {
        ...DEFAULT_LLM_CONFIG,
        activeExternal: 'openai_compatible',
        models: { openai_compatible: 'local' },
        compatibleBaseUrl: 'http://localhost:11434/v1',
      },
    });
    vi.mocked(api.testConnection).mockResolvedValue({ ok: true });
    render(<AiPanel api={api} />);
    const box = await section();
    const input = (await screen.findByLabelText('최근 1시간 호출 수 한도')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '3' } });
    expect(screen.queryByText(/저장된 키:/)).toBeNull();
    const usage = idleUsage();
    usage.totals.hour.calls = 1;
    vi.mocked(api.usageStatus).mockResolvedValue(usage);
    await userEvent.click(await screen.findByRole('button', { name: '연결 시험' }));
    await waitFor(() => expect(box.querySelector('[data-metric="calls"]')?.textContent).toContain('1 사용'));
    expect(input.value).toBe('3');
  });

  it('최근 1시간·24시간 사용량과 한도, 제공자별 합계, 이 기기에만 둔다는 안내를 보인다', async () => {
    const usage: UsageStatus = {
      ...idleUsage(),
      totals: {
        hour: { calls: 3, input: 1200, output: 300, cache: 0 },
        day: { calls: 7, input: 5000, output: 900, cache: 40 },
      },
      byProvider: {
        openai: { hour: { ...ZERO }, day: { calls: 7, input: 5000, output: 900, cache: 40 } },
        'old-provider': { hour: { ...ZERO }, day: { calls: 1, input: 20, output: 10, cache: 0 } },
        toString: { hour: { ...ZERO }, day: { calls: 1, input: 30, output: 10, cache: 0 } },
      },
    };
    const { api } = fakeApi({}, { usageStatus: vi.fn(async () => usage) });
    render(<AiPanel api={api} />);
    const box = await section();
    await waitFor(() => expect(limit('최근 1시간 호출 수 한도').value).toBe('60'));
    expect(limit('최근 24시간 입력 토큰 한도').value).toBe('1500000');
    const calls = box.querySelector('[data-metric="calls"]') as HTMLElement;
    expect(calls.textContent).toContain('3 사용');
    expect(calls.textContent).toContain('7 사용');
    expect(box.textContent).toContain('OpenAI: 호출 7, 입력 5,000, 출력 900, 캐시 40');
    expect(box.textContent).toContain('old-provider: 호출 1, 입력 20, 출력 10, 캐시 0');
    expect(box.textContent).toContain('toString: 호출 1, 입력 30, 출력 10, 캐시 0');
    expect(box.querySelector('[data-notice="usage-tokens"]')?.textContent).toContain('각 제공자의 사용량 화면');
    expect(box.querySelector('[data-notice="usage-local"]')?.textContent).toContain('이 기기에만');
    expect(box.querySelector('[data-usage-block]')).toBeNull();
  });

  it('다른 탭에서 돌아오면 사용량과 저장한 한도를 갱신하고 편집 중인 값은 유지한다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    const input = (await screen.findByLabelText('최근 1시간 호출 수 한도')) as HTMLInputElement;
    const usage = idleUsage();
    usage.settings = structuredClone(usage.settings);
    usage.settings.limits.calls.hour = 7;
    usage.totals.hour.calls = 7;
    vi.mocked(api.usageStatus).mockResolvedValue(usage);
    fireEvent.focus(window);
    await waitFor(() => expect(input.value).toBe('7'));
    fireEvent.change(input, { target: { value: '9' } });
    vi.mocked(api.usageStatus).mockResolvedValue(idleUsage());
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText('7 사용')).toBeNull());
    expect(input.value).toBe('9');
  });

  it('재개 시각의 초를 버리지 않고 다음 초로 올린다', async () => {
    const retryAt = new Date(2026, 11, 15, 8, 49, 55, 838).getTime();
    const usage = idleUsage();
    usage.block = { metric: 'calls', window: 'hour', limit: 7, used: 7, retryAt };
    const { api } = fakeApi({}, { usageStatus: async () => usage });
    render(<AiPanel api={api} />);
    expect((await screen.findByRole('alert')).textContent).toContain('08:49:56');
  });

  it('막혀 있으면 맨 위에 언제 다시 쓸 수 있는지 알린다', async () => {
    const retryAt = Date.UTC(2026, 11, 6, 9, 5);
    const { api } = fakeApi(
      {},
      {
        usageStatus: vi.fn(async () => ({
          ...idleUsage(),
          block: { metric: 'output' as const, window: 'day' as const, limit: 300_000, used: 299_000, retryAt },
        })),
      },
    );
    render(<AiPanel api={api} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      `외부 AI 모델 사용 한도에 닿았습니다(최근 24시간 출력 토큰 299,000 / 300,000). ${formatTime(retryAt)}부터 다시 쓸 수 있습니다.`,
    );
  });

  it('저장: 빈 칸은 제한 없음(경고), 틀린 칸은 보내지 않고 이유를 보인다, 맞으면 저장하고 다시 읽는다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    await section();
    await waitFor(() => expect(limit('최근 1시간 캐시 토큰 한도').value).toBe('300000'));
    const save = screen.getByRole('button', { name: '한도 저장' });

    fireEvent.change(limit('최근 1시간 호출 수 한도'), { target: { value: '' } });
    await userEvent.click(save);
    expect(await screen.findByText('최근 1시간 호출 수: 1~6,000 사이의 정수를 넣으세요.')).toBeTruthy();
    fireEvent.change(limit('최근 1시간 호출 수 한도'), { target: { value: '30' } });
    fireEvent.change(limit('최근 1시간 출력 토큰 한도'), { target: { value: '4095' } });
    await userEvent.click(save);
    expect(await screen.findByText('최근 1시간 출력 토큰: 4,096~6,000,000 사이의 정수를 넣으세요.')).toBeTruthy();
    fireEvent.change(limit('최근 1시간 출력 토큰 한도'), { target: { value: '4096' } });
    fireEvent.change(screen.getByLabelText('사용 기록 보관(일)'), { target: { value: '91' } });
    await userEvent.click(save);
    expect(await screen.findByText('보관 기간은 1~90일 사이의 정수로 넣으세요.')).toBeTruthy();
    expect(api.saveUsage).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('사용 기록 보관(일)'), { target: { value: '30' } });
    fireEvent.change(limit('최근 24시간 캐시 토큰 한도'), { target: { value: ' ' } });
    expect(await screen.findByText(/비운 칸은 제한하지 않습니다/)).toBeTruthy();
    const loads = (api.usageStatus as ReturnType<typeof vi.fn>).mock.calls.length;
    await userEvent.click(save);
    expect(await screen.findByText('한도를 저장했습니다.')).toBeTruthy();
    expect(api.saveUsage).toHaveBeenCalledWith({
      limits: {
        ...DEFAULT_USAGE_SETTINGS.limits,
        calls: { hour: 30, day: 300 },
        output: { hour: 4096, day: 300_000 },
        cache: { hour: 300_000, day: null },
      },
      retentionDays: 30,
    });
    expect((api.usageStatus as ReturnType<typeof vi.fn>).mock.calls.length).toBe(loads + 1);
  });

  it('숫자가 아닌 값은 막고, 백그라운드가 거절한 칸도 이유로 보인다', async () => {
    const { api } = fakeApi(
      {},
      {
        saveUsage: vi.fn(async () => ({
          ok: false as const,
          reason: 'bad-limit',
          problem: { metric: 'input' as const, window: 'day' as const },
        })),
      },
    );
    render(<AiPanel api={api} />);
    await section();
    await waitFor(() => expect(limit('최근 1시간 입력 토큰 한도').value).toBe('300000'));
    fireEvent.change(limit('최근 1시간 입력 토큰 한도'), { target: { value: '1e5' } });
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    expect(await screen.findByText(/최근 1시간 입력 토큰: 1~30,000,000/)).toBeTruthy();
    expect(api.saveUsage).not.toHaveBeenCalled();
    fireEvent.change(limit('최근 1시간 입력 토큰 한도'), { target: { value: '100000' } });
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    expect(await screen.findByText(/최근 24시간 입력 토큰: 1~150,000,000/)).toBeTruthy();
  });

  it('기록 지우기는 두 단계이고 한도를 처음부터 다시 센다고 알린다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    await section();
    await userEvent.click(await screen.findByRole('button', { name: '사용 기록 지우기' }));
    expect(screen.getByText(/한도를 처음부터 다시 셉니다/)).toBeTruthy();
    expect(api.clearUsage).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    expect(await screen.findByText('사용 기록을 지웠습니다.')).toBeTruthy();
    expect(api.clearUsage).toHaveBeenCalledTimes(1);
  });

  it('사용 기록을 읽지 못하면 알린다', async () => {
    const { api } = fakeApi({}, { usageStatus: vi.fn(async () => null) });
    render(<AiPanel api={api} />);
    expect(await screen.findByText('사용 기록을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '한도 저장' })).toBeNull();
  });

  it('저장된 제한 없음은 빈 칸으로 보이고 빈 보관 기간은 저장하지 않는다', async () => {
    const usage = idleUsage();
    usage.settings = structuredClone(usage.settings);
    usage.settings.limits.cache.hour = null;
    const { api } = fakeApi({}, { usageStatus: vi.fn(async () => usage) });
    render(<AiPanel api={api} />);
    await waitFor(() => expect(limit('최근 1시간 캐시 토큰 한도').value).toBe(''));
    fireEvent.change(screen.getByLabelText('사용 기록 보관(일)'), { target: { value: '' } });
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    expect(await screen.findByText('보관 기간은 1~90일 사이의 정수로 넣으세요.')).toBeTruthy();
    expect(api.saveUsage).not.toHaveBeenCalled();
  });

  it('한도 저장이나 사용 기록 삭제가 실패하면 오류를 알리고 다시 시도할 수 있다', async () => {
    const { api } = fakeApi(
      {},
      {
        saveUsage: vi.fn(async () => ({ ok: false as const, reason: 'error' })),
        clearUsage: vi.fn(async () => ({ ok: false as const, reason: 'error' })),
      },
    );
    render(<AiPanel api={api} />);
    await waitFor(() => expect(limit('최근 1시간 호출 수 한도').value).toBe('60'));
    await userEvent.click(screen.getByRole('button', { name: '한도 저장' }));
    expect(await screen.findByText('사용 기록을 읽지 못했습니다.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '사용 기록 지우기' }));
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    expect(await screen.findByText('사용 기록을 읽지 못했습니다.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '사용 기록 지우기' })).toBeTruthy();
    expect(api.clearUsage).toHaveBeenCalledOnce();
  });
});
