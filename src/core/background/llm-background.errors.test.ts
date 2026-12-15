import { describe, expect, it, vi } from 'vitest';
import { createLlmBackground } from './llm-background';
import { createLlmClient } from '../llm/client';
import { DEFAULT_USAGE_SETTINGS } from '../llm/usage/limits';
import { LLM_TASKS } from '../llm/tasks';

function ask(background: ReturnType<typeof createLlmBackground>, message: unknown): Promise<unknown> {
  return new Promise((resolve) => background.onMessage(message, {}, resolve));
}

describe('AI 메시지 오류 응답', () => {
  it('실행 ID가 없어도 작업을 끝내며 없는 실행의 취소는 영향이 없다', async () => {
    const client = createLlmClient({ providers: {} });
    const background = createLlmBackground({ client, tasks: LLM_TASKS });
    expect(await ask(background, { type: 'llm-run', task: 'extract-bib', input: { text: '본문' } })).toEqual({
      ok: false,
      reason: 'not-configured',
    });
    expect(await ask(background, { type: 'llm-cancel', runId: 'missing' })).toEqual({ ok: true, cancelled: false });
    expect(background.onMessage({ type: 'unknown' }, {}, vi.fn())).toBe(false);
  });

  it('같은 실행 ID를 다시 쓰면 앞선 작업을 중단하고 새 작업 취소는 유지한다', async () => {
    const client = createLlmClient({ providers: {} });
    const first = Promise.withResolvers<{ ok: false; reason: 'aborted' }>();
    const second = Promise.withResolvers<{ ok: false; reason: 'aborted' }>();
    const signals: AbortSignal[] = [];
    const generate = vi.spyOn(client, 'generateObject').mockImplementation((request) => {
      signals.push(request.signal!);
      return signals.length === 1 ? first.promise : second.promise;
    });
    const background = createLlmBackground({ client, tasks: LLM_TASKS });
    const run = () => ask(background, { type: 'llm-run', task: 'extract-bib', input: { text: '본문' }, runId: 'same' });
    const previous = run();
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    const current = run();
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    expect(signals[0]!.aborted).toBe(true);
    expect(signals[1]!.aborted).toBe(false);
    first.resolve({ ok: false, reason: 'aborted' });
    expect(await previous).toEqual({ ok: false, reason: 'aborted' });
    expect(await ask(background, { type: 'llm-cancel', runId: 'same' })).toEqual({ ok: true, cancelled: true });
    expect(signals[1]!.aborted).toBe(true);
    second.resolve({ ok: false, reason: 'aborted' });
    expect(await current).toEqual({ ok: false, reason: 'aborted' });
    expect(await ask(background, { type: 'llm-cancel', runId: 'same' })).toEqual({ ok: true, cancelled: false });
  });

  it('완료된 실행은 취소 목록에서 제거해 같은 ID를 다시 사용할 수 있다', async () => {
    const client = createLlmClient({ providers: {} });
    const background = createLlmBackground({ client, tasks: LLM_TASKS });
    const run = () => ask(background, { type: 'llm-run', task: 'extract-bib', input: { text: '본문' }, runId: 'done' });
    expect(await run()).toEqual({ ok: false, reason: 'not-configured' });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(await ask(background, { type: 'llm-cancel', runId: 'done' })).toEqual({ ok: true, cancelled: false });
    expect(await run()).toEqual({ ok: false, reason: 'not-configured' });
  });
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

  it('실행기가 예외를 내면 상세 내용을 숨기고 오류만 응답한다', async () => {
    const client = createLlmClient({ providers: {} });
    vi.spyOn(client, 'generateObject').mockRejectedValue(new Error('secret request content'));
    const background = createLlmBackground({ client, tasks: LLM_TASKS });
    expect(
      await ask(background, { type: 'llm-run', task: 'extract-bib', input: { text: '본문' }, runId: 'failed' }),
    ).toEqual({
      ok: false,
      reason: 'error',
    });
    await vi.waitFor(async () =>
      expect(await ask(background, { type: 'llm-cancel', runId: 'failed' })).toEqual({
        ok: true,
        cancelled: false,
      }),
    );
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

  it('보관소가 처리하지 않는 일반 AI 메시지는 실행기에 전달한다', async () => {
    const client = createLlmClient({ providers: {} });
    const vaultHandler = vi.fn(() => null);
    const background = createLlmBackground({ client, tasks: [], vault: { onMessage: vaultHandler } as never });
    expect(await ask(background, { type: 'llm-status' })).toMatchObject({ available: false });
    expect(vaultHandler).toHaveBeenCalledWith({ type: 'llm-status' }, expect.any(Function));
  });
});

it.each([false, true])('자동 추출 규칙 제안이 완료되거나 실패해도 응답을 마친다 (실패=%s)', async (fail) => {
  const suggestRule = vi.fn(async () => {
    if (fail) throw new Error('model failed');
  });
  const background = createLlmBackground({ client: createLlmClient({ providers: {} }), tasks: [], suggestRule });
  expect(await ask(background, { type: 'llm-auto-rule', pageUrl: 'https://example.org/a', tabId: 12 })).toBeNull();
  expect(suggestRule).toHaveBeenCalledWith('https://example.org/a', 12);
});
