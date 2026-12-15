import { describe, expect, it, vi } from 'vitest';
import { createLlmBackground } from './llm-background';
import { createLlmClient } from '../llm/client';
import { DEFAULT_USAGE_SETTINGS } from '../llm/usage/limits';

function ask(background: ReturnType<typeof createLlmBackground>, message: unknown): Promise<unknown> {
  return new Promise((resolve) => background.onMessage(message, {}, resolve));
}

describe('AI 메시지 오류 응답', () => {
  it('상태와 연결 시험에 실패하면 오류를 응답한다', async () => {
    const client = createLlmClient({ providers: {} });
    vi.spyOn(client, 'status').mockRejectedValue(new Error('unavailable'));
    const background = createLlmBackground({
      client,
      tasks: [],
      testConnection: async () => {
        throw new Error('network');
      },
    });
    expect(await ask(background, { type: 'llm-status' })).toEqual({
      available: false,
      provider: null,
      reason: 'error',
    });
    expect(await ask(background, { type: 'llm-test-connection' })).toEqual({ ok: false, reason: 'error' });
  });

  it('연결 시험이 설정되지 않았으면 즉시 알려 준다', async () => {
    const background = createLlmBackground({ client: createLlmClient({ providers: {} }), tasks: [] });
    expect(await ask(background, { type: 'llm-test-connection' })).toEqual({ ok: false, reason: 'not-configured' });
  });

  it('사용량 저장소가 실패하면 오류를 알리고 잘못된 한도는 저장하지 않는다', async () => {
    const usage = {
      status: vi.fn().mockRejectedValue(new Error('read')),
      save: vi.fn().mockRejectedValue(new Error('write')),
      clear: vi.fn().mockRejectedValue(new Error('clear')),
    };
    const background = createLlmBackground({ client: createLlmClient({ providers: {} }), tasks: [], usage });
    expect(await ask(background, { type: 'llm-usage-status' })).toEqual({ ok: false, reason: 'error' });
    expect(await ask(background, { type: 'llm-usage-save', settings: null })).toEqual({
      ok: false,
      reason: 'bad-limit',
      problem: null,
    });
    expect(usage.save).not.toHaveBeenCalled();
    expect(await ask(background, { type: 'llm-usage-save', settings: DEFAULT_USAGE_SETTINGS })).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(await ask(background, { type: 'llm-usage-clear' })).toEqual({ ok: false, reason: 'error' });
  });

  it('보관소가 메시지를 처리하면 AI 실행기에는 전달하지 않는다', () => {
    const response = vi.fn();
    const client = createLlmClient({ providers: {} });
    const status = vi.spyOn(client, 'status');
    const background = createLlmBackground({
      client,
      tasks: [],
      vault: {
        onMessage: (_message: unknown, sendResponse: (value: unknown) => void) => {
          sendResponse({ handled: true });
          return false;
        },
      } as never,
    });
    expect(background.onMessage({ type: 'llm-status' }, {}, response)).toBe(false);
    expect(response).toHaveBeenCalledWith({ handled: true });
    expect(status).not.toHaveBeenCalled();
  });
});
