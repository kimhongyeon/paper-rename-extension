import { beforeEach, expect, it, vi } from 'vitest';
import { LLM_MESSAGES } from '../../core/messaging/messages';
import { browserNlPresetApi } from './NlPresetBox';

const send = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: send } } }));
beforeEach(() => send.mockReset());

it('모델 상태 응답을 정규화하고 빈 응답이나 통신 오류는 실패로 처리한다', async () => {
  send.mockResolvedValueOnce({ available: true }).mockResolvedValueOnce({ available: false, reason: 'needs-download' });
  send.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('disconnected'));
  expect(await browserNlPresetApi.status()).toEqual({ available: true });
  expect(await browserNlPresetApi.status()).toEqual({ available: false, reason: 'needs-download' });
  expect(await browserNlPresetApi.status()).toEqual({ available: false, reason: 'error' });
  expect(await browserNlPresetApi.status()).toEqual({ available: false, reason: 'error' });
  expect(send).toHaveBeenCalledWith({ type: LLM_MESSAGES.STATUS });
});

it('문장과 자료 유형을 함께 전달하고 결과가 없거나 연결이 끊기면 실패로 처리한다', async () => {
  const value = { name: '양식', locale: 'default', fields: [] };
  send.mockResolvedValueOnce({ ok: true, value });
  send.mockResolvedValueOnce({ ok: false, reason: 'quota' });
  send.mockResolvedValueOnce({ ok: true });
  send.mockRejectedValueOnce(new Error('disconnected'));
  expect(await browserNlPresetApi.run('자료 정리', 'report')).toEqual({ ok: true, value });
  expect(send).toHaveBeenCalledWith({
    type: LLM_MESSAGES.RUN,
    task: 'nl-preset',
    input: { text: '자료 정리', side: 'report' },
  });
  expect(await browserNlPresetApi.run('문장', 'paper')).toEqual({ ok: false, reason: 'quota' });
  expect(await browserNlPresetApi.run('문장', 'paper')).toEqual({ ok: false, reason: 'error' });
  expect(await browserNlPresetApi.run('문장', 'paper')).toEqual({ ok: false, reason: 'error' });
});
