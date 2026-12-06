// 5.10(PLAN.md 11.9): 옵션의 AI 탭. 첫 연결 순서(권한 요청이 맨 처음 → 잠금 암호 설정 → 키 저장 → 설정 저장),
// 키 칸은 저장 뒤 비우고 화면에 키 문자열이 남지 않는다, 잠금 풀기, 초기화는 두 단계 확인, 호환 서버 주소 검사,
// 이유 문구, 영어 화면.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LLM_CONFIG } from '../../../src/core/llm/llm-config';
import type { VaultStatus } from '../../../src/core/vault/vault';
import type { AiApi, AiState } from '../../../src/ui/options/ai-api';
import { AiPanel } from '../../../src/ui/options/AiPanel';
import { useUiLanguage } from '../../helpers/fake-i18n';

afterEach(cleanup);

const KEY = 'sk-UI-TEST-0123456789abcdef';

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
        ...(patch.activeExternal !== undefined ? { activeExternal: patch.activeExternal as never } : {}),
      };
      return { ok: true as const };
    }),
    setAutoLock: vi.fn(async () => ({ ok: true as const })),
    testConnection: vi.fn(async () => ({ ok: false as const, reason: 'auth-failed' })),
    ...overrides,
  } satisfies AiApi;
  return { api, order };
}

async function chooseOpenai() {
  await userEvent.selectOptions(await screen.findByLabelText('제공자'), 'openai');
  await userEvent.type(screen.getByLabelText('모델 ID'), 'test-model');
}

describe('AI 탭(5.10)', () => {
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
    await userEvent.type(screen.getByLabelText(/^서버 주소/), 'http://llm.example.org/v1');
    await userEvent.click(screen.getByRole('button', { name: '저장하고 연결' }));
    expect(await screen.findByText('서버 주소는 https이거나 이 기기의 http 주소여야 합니다.')).toBeTruthy();
    expect(api.requestPermission).not.toHaveBeenCalled();
  });

  it('잠겨 있으면 잠금 풀기, 틀린 암호는 이유를 보인다', async () => {
    const { api } = fakeApi({ exists: true, unlocked: false });
    render(<AiPanel api={api} />);
    expect(await screen.findByText('잠겨 있습니다. 외부 AI 모델을 쓰려면 잠금을 푸세요.')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀기' }));
    expect(await screen.findByText('잠금 암호가 맞지 않습니다.')).toBeTruthy();
    await userEvent.clear(screen.getByLabelText('잠금 암호'));
    await userEvent.type(screen.getByLabelText('잠금 암호'), 'Correct-Horse-9');
    await userEvent.click(screen.getByRole('button', { name: '잠금 풀기' }));
    expect(await screen.findByText('잠금이 풀려 있습니다.')).toBeTruthy();
  });

  it('초기화는 두 단계로만, 연결 시험 실패는 이유를 보인다', async () => {
    const { api, order } = fakeApi({ exists: true, unlocked: true });
    render(<AiPanel api={api} />);
    await userEvent.click(await screen.findByRole('button', { name: '보관소 초기화' }));
    expect(order).not.toContain('reset');
    expect(screen.getByText('저장한 키와 잠금 암호를 모두 지웁니다. 되돌릴 수 없습니다.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '지우기' }));
    await waitFor(() => expect(order).toContain('reset'));
    cleanup();
    const configured = fakeApi({ exists: true, unlocked: true });
    vi.mocked(configured.api.state).mockResolvedValue({
      vault: { exists: true, unlocked: true, items: { openai: { last4: 'abcd', origin: 'https://api.openai.com' } } },
      config: { ...DEFAULT_LLM_CONFIG, activeExternal: 'openai', models: { openai: 'test-model' } },
    });
    render(<AiPanel api={configured.api} />);
    await userEvent.click(await screen.findByRole('button', { name: '연결 시험' }));
    expect(await screen.findByText('외부 AI 모델이 API 키를 받아들이지 않았습니다. 키를 확인해 주세요.')).toBeTruthy();
  });

  it('자동 보강 안내에 시간당 상한이 들어가고, 영어 화면에 한글이 없다', async () => {
    const { api } = fakeApi();
    render(<AiPanel api={api} />);
    expect(await screen.findByText(/시간당 외부 10회, 내장 30회/)).toBeTruthy();
    cleanup();
    useUiLanguage('en');
    const english = fakeApi();
    render(<AiPanel api={english.api} />);
    await userEvent.selectOptions(await screen.findByLabelText('Provider'), 'openai_compatible');
    const text = document.body.textContent ?? '';
    expect(text.split('\n').filter((line) => /[가-힣]/.test(line))).toEqual([]);
    useUiLanguage('ko');
  });
});

describe('이유 문구(6.6b)', () => {
  it('사용 한도(quota)는 연결 실패가 아니라 한도 안내로 보인다', async () => {
    const { aiReasonMessage } = await import('../../../src/ui/options/AiPanel');
    expect(aiReasonMessage('quota')).toContain('사용 한도에 닿아 보내지 않았습니다');
    expect(aiReasonMessage('unknown-thing')).toBe(aiReasonMessage('error'));
  });
});
