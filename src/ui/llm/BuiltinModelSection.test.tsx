// 5.2(PLAN.md 11.4): 옵션의 크롬 내장 모델 칸. 상태별 안내, 내려받기는 버튼을 눌렀을 때만(사용자 동작) 시작한다.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LanguageModelApi, LanguageModelAvailability } from '../../core/llm/providers/chrome-builtin';
import { BuiltinModelSection } from './BuiltinModelSection';

afterEach(cleanup);

function fakeApi(states: LanguageModelAvailability[], createImpl?: LanguageModelApi['create']) {
  let index = 0;
  const api: LanguageModelApi = {
    availability: vi.fn(async () => states[Math.min(index++, states.length - 1)] ?? 'unavailable'),
    create: vi.fn(createImpl ?? (async () => ({ prompt: async () => '', destroy: vi.fn() }))),
  };
  return api;
}

describe('BuiltinModelSection', () => {
  it.each([
    ['unavailable', '이 기기에서는 내장 AI 모델을 쓸 수 없습니다'],
    ['downloading', '내장 AI 모델을 내려받는 중입니다.'],
    ['available', '내장 AI 모델을 쓸 수 있습니다.'],
  ] as const)('%s 상태를 안내한다(내려받기 단추 없음)', async (state, text) => {
    const api = fakeApi([state]);
    render(<BuiltinModelSection api={() => api} />);
    expect(await screen.findByText(new RegExp(text.replace(/[().]/g, '\\$&')))).toBeTruthy();
    expect(screen.queryByRole('button', { name: '모델 내려받기' })).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('다른 탭에서 시작한 다운로드가 끝나면 사용 가능으로 바뀐다', async () => {
    const api = fakeApi(['downloading', 'available']);
    vi.useFakeTimers();
    try {
      render(<BuiltinModelSection api={() => api} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(screen.getByRole('status').textContent).not.toContain('0%');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100);
      });
      expect(screen.getByRole('status').textContent).toContain('쓸 수 있습니다');
      expect(api.create).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('LanguageModel이 없으면 크롬 버전 안내', async () => {
    render(<BuiltinModelSection api={() => undefined} />);
    expect(await screen.findByText(/크롬 138 이상이 필요합니다/)).toBeTruthy();
  });

  it('내려받기 전이면 단추를 보이고, 누르면 진행률을 보며 내려받은 뒤 쓸 수 있음으로 바뀐다', async () => {
    let report: ((event: { loaded: number }) => void) | undefined;
    let finish: () => void = () => undefined;
    const destroy = vi.fn();
    const api = fakeApi(['downloadable', 'available'], (options?: object) => {
      const monitor = (
        options as {
          monitor: (m: { addEventListener: (t: string, l: (e: { loaded: number }) => void) => void }) => void;
        }
      ).monitor;
      monitor({ addEventListener: (_type, listener) => (report = listener) });
      return new Promise((resolve) => {
        finish = () => resolve({ prompt: async () => '', destroy });
      });
    });
    render(<BuiltinModelSection api={() => api} />);
    expect(api.create).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: '모델 내려받기' }));
    expect(api.create).toHaveBeenCalledTimes(1);
    report?.({ loaded: 0.42 });
    expect(await screen.findByText('모델을 내려받는 중입니다(42%).')).toBeTruthy();
    finish();
    expect(await screen.findByText('내장 AI 모델을 쓸 수 있습니다.')).toBeTruthy();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('내려받기가 실패하면 알린다', async () => {
    const api = fakeApi(['downloadable', 'downloadable'], async () => Promise.reject(new Error('net')));
    render(<BuiltinModelSection api={() => api} />);
    await userEvent.click(await screen.findByRole('button', { name: '모델 내려받기' }));
    await waitFor(() => expect(screen.getByText('내려받지 못했습니다. 잠시 뒤 다시 시도해 주세요.')).toBeTruthy());
  });
});

it('자동 안내는 누르기 전에는 받지 않고 스캔본은 이미지 입력으로 내려받는다', async () => {
  const api = fakeApi(['downloadable', 'available']);
  const dismiss = vi.fn();
  render(<BuiltinModelSection api={() => api} offer={{ scan: true, dismiss }} />);
  const button = await screen.findByRole('button', { name: '모델 내려받기' });
  expect(api.create).not.toHaveBeenCalled();
  await userEvent.click(button);
  expect(api.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ expectedInputs: [{ type: 'text' }, { type: 'image' }] }),
  );
  await userEvent.click(await screen.findByRole('button', { name: '닫기' }));
  expect(dismiss).toHaveBeenCalledOnce();
});

it('상태 조회 오류와 다운로드 중의 오류를 구분한다', async () => {
  const api = fakeApi(['downloadable'], async () => {
    throw new Error('offline');
  });
  const offer = { scan: false, start: vi.fn(), dismiss: vi.fn() };
  const view = render(<BuiltinModelSection api={() => api} offer={offer} />);
  await userEvent.click(await screen.findByRole('button', { name: '모델 내려받기' }));
  expect(offer.start).toHaveBeenCalledOnce();
  expect(await screen.findByRole('alert')).toBeTruthy();
  view.unmount();
  vi.mocked(api.availability).mockRejectedValueOnce(new Error());
  render(<BuiltinModelSection api={() => api} />);
  const { t } = await import('../i18n');
  expect(await screen.findByText(t('options.general.aiCheckFailed'))).toBeTruthy();
});
it('버튼을 누르기 전에 API가 사라지면 모델 생성을 시도하지 않는다', async () => {
  const api = fakeApi(['downloadable']);
  let current: LanguageModelApi | undefined = api;
  render(<BuiltinModelSection api={() => current} />);
  const button = await screen.findByRole('button', { name: '모델 내려받기' });
  current = undefined;
  await userEvent.click(button);
  expect(api.create).not.toHaveBeenCalled();
});
it.each([false, true])('화면을 떠나면 늦은 모델 조회 응답을 무시한다 (주기 조회 %s)', async (polling) => {
  vi.useFakeTimers();
  try {
    const api = fakeApi(['downloading']);
    const pending = Promise.withResolvers<LanguageModelAvailability>();
    if (polling) vi.mocked(api.availability).mockResolvedValueOnce('downloading');
    vi.mocked(api.availability).mockReturnValueOnce(pending.promise);
    const view = render(<BuiltinModelSection api={() => api} />);
    await act(async () => {});
    if (polling)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
    view.unmount();
    await act(async () => pending.resolve('available'));
    await vi.advanceTimersByTimeAsync(3001);
    expect(api.availability).toHaveBeenCalledTimes(polling ? 2 : 1);
  } finally {
    vi.useRealTimers();
  }
});
