// 5.1(PLAN.md 11.3): LLM 메시지 경로. 확장 페이지(팝업)에서만 받고, 콘텐츠 스크립트·모르는 작업·큰 입력은 거른다.
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createLlmBackground } from '../../src/core/background/llm-background';
import { createLlmClient } from '../../src/core/llm/client';
import { untrusted } from '../../src/core/llm/prompt';
import { defineTask } from '../../src/core/llm/tasks/task';
import { LLM_TASKS } from '../../src/core/llm/tasks';
import { DEFAULT_USAGE_SETTINGS } from '../../src/core/llm/usage/limits';
import { createWorker, type Loose, type Worker } from '../helpers/worker';
import { fakeProvider } from '../helpers/fake-llm';

const ID = 'random-unpacked-id';
const POPUP = { id: ID, url: `chrome-extension://${ID}/popup.html` };
const CONTENT = { id: ID, url: 'https://www.kci.go.kr/kciportal/ci/x.kci', tab: { id: 22 }, frameId: 0 };
const NO_RESPONSE = Symbol('no-response');

let worker: Worker;
afterEach(() => worker?.dispose());

/** onMessage 리스너에 보내고 비동기 응답을 기다린다. 아무도 맡지 않으면 NO_RESPONSE */
function ask(payload: Loose, sender: Loose): Promise<Loose> {
  return new Promise((resolve) => {
    const handled = worker.chrome.runtime.onMessage.listeners.map((fn) => fn(payload, sender, resolve));
    if (!handled.some((value) => value === true)) resolve(NO_RESPONSE);
  });
}

const title = defineTask({
  name: 'title',
  input: z.object({ text: z.string() }),
  output: z.object({ title: z.string() }),
  system: 'Return the title.',
  buildPrompt: (input) => untrusted(input.text),
});

describe('LLM 메시지', () => {
  it('엔트리포인트와 같은 구성(제공자 없음): 팝업의 llm-status는 쓸 수 없음, llm-run은 모르는 작업', async () => {
    worker = createWorker({
      llm: createLlmBackground({ client: createLlmClient({ providers: {} }), tasks: LLM_TASKS }),
    });
    expect(await ask({ type: 'llm-status' }, POPUP)).toEqual({
      available: false,
      externalAvailable: false,
      provider: null,
      reason: 'not-configured',
      capabilities: { vision: false, maxInputTokens: 0 },
    });
    expect(await ask({ type: 'llm-run', task: 'title', input: { text: 'x' } }, POPUP)).toEqual({
      ok: false,
      reason: 'unknown-task',
    });
  });

  it('팝업에서 작업을 실행하면 사용자 실행으로 돌고 값을 돌려준다', async () => {
    const builtin = fakeProvider({ replies: ['{"title":"백제 토기"}'] });
    worker = createWorker({
      llm: createLlmBackground({ client: createLlmClient({ providers: { builtin } }), tasks: [title] }),
    });
    expect(await ask({ type: 'llm-run', task: 'title', input: { text: '본문' } }, POPUP)).toEqual({
      ok: true,
      value: { title: '백제 토기' },
      provider: 'chrome-builtin',
    });
    expect(builtin.calls[0]?.prompt).toBe(untrusted('본문'));
  });

  it('콘텐츠 스크립트·웹 페이지에서 온 LLM 메시지는 받지 않는다', async () => {
    const builtin = fakeProvider({ replies: ['{"title":"x"}'] });
    worker = createWorker({
      llm: createLlmBackground({ client: createLlmClient({ providers: { builtin } }), tasks: [title] }),
    });
    expect(await ask({ type: 'llm-run', task: 'title', input: { text: 'x' } }, CONTENT)).toBe(NO_RESPONSE);
    expect(await ask({ type: 'llm-status' }, CONTENT)).toBe(NO_RESPONSE);
    expect(
      await ask(
        { type: 'llm-run', task: 'title', input: { text: 'x' } },
        { id: 'other-extension', url: 'chrome-extension://other-extension/x.html' },
      ),
    ).toBe(NO_RESPONSE);
    expect(builtin.calls).toHaveLength(0);
  });

  it('작업 이름·prefer·입력 크기가 이상하면 받지 않는다', async () => {
    const builtin = fakeProvider({ replies: ['{"title":"x"}'] });
    worker = createWorker({
      llm: createLlmBackground({ client: createLlmClient({ providers: { builtin } }), tasks: [title] }),
    });
    expect(await ask({ type: 'llm-run', task: 'Title; drop', input: {} }, POPUP)).toBe(NO_RESPONSE);
    expect(await ask({ type: 'llm-run', task: 'title', input: { text: 'x' }, prefer: 'cheapest' }, POPUP)).toBe(
      NO_RESPONSE,
    );
    expect(await ask({ type: 'llm-run', task: 'title', input: { text: 'x'.repeat(50_001) } }, POPUP)).toBe(NO_RESPONSE);
    expect(builtin.calls).toHaveLength(0);
  });

  it('6.4: 이미지 작업(ocr-bib)만 큰 입력을 받고, 늘 외부 모델로 보낸다(외부가 없으면 not-configured)', async () => {
    const builtin = fakeProvider({ vision: true, replies: ['{"title":"x","authors":[]}'] });
    worker = createWorker({
      llm: createLlmBackground({ client: createLlmClient({ providers: { builtin } }), tasks: LLM_TASKS }),
    });
    const base64 = 'A'.repeat(1_000_000);
    expect(
      await ask({ type: 'llm-run', task: 'ocr-bib', input: { image: { mediaType: 'image/jpeg', base64 } } }, POPUP),
    ).toEqual({ ok: false, reason: 'not-configured' });
    expect(await ask({ type: 'llm-run', task: 'pdf-bib', input: { text: base64 } }, POPUP)).toBe(NO_RESPONSE);
    expect(
      await ask(
        {
          type: 'llm-run',
          task: 'ocr-bib',
          input: { image: { mediaType: 'image/jpeg', base64: 'A'.repeat(4_001_001) } },
        },
        POPUP,
      ),
    ).toBe(NO_RESPONSE);
    expect(builtin.calls).toHaveLength(0);
  });

  it('6.4: runId를 붙인 실행은 llm-cancel로 멈추고(제공자 호출에 중단 신호가 간다), 이상한 runId는 받지 않는다', async () => {
    let seen: AbortSignal | undefined;
    const hanging = {
      ...fakeProvider(),
      async generate(_request: unknown, signal?: AbortSignal) {
        seen = signal;
        return new Promise<string>((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        );
      },
    };
    worker = createWorker({
      llm: createLlmBackground({ client: createLlmClient({ providers: { builtin: hanging } }), tasks: [title] }),
    });
    const pending = ask({ type: 'llm-run', task: 'title', input: { text: 'x' }, runId: 'run-1' }, POPUP);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen?.aborted).toBe(false);
    expect(await ask({ type: 'llm-cancel', runId: 'run-1' }, POPUP)).toEqual({ ok: true, cancelled: true });
    expect(await pending).toEqual({ ok: false, reason: 'aborted' });
    expect(seen?.aborted).toBe(true);
    expect(await ask({ type: 'llm-cancel', runId: 'run-1' }, POPUP)).toEqual({ ok: true, cancelled: false });
    expect(await ask({ type: 'llm-cancel', runId: 'run 1; x' }, POPUP)).toBe(NO_RESPONSE);
    expect(await ask({ type: 'llm-cancel', runId: 'run-1' }, CONTENT)).toBe(NO_RESPONSE);
    expect(await ask({ type: 'llm-run', task: 'title', input: { text: 'x' }, runId: 7 }, POPUP)).toBe(NO_RESPONSE);
  });

  it('LLM 쪽을 넣지 않으면 LLM 메시지에 아무도 답하지 않는다(다른 메시지는 그대로)', async () => {
    worker = createWorker();
    expect(await ask({ type: 'llm-status' }, POPUP)).toBe(NO_RESPONSE);
  });

  it('6.6b: 사용 한도 메시지(상태·저장·지우기). 저장은 모양·범위를 검사한 값만 넘긴다', async () => {
    const saved: unknown[] = [];
    let cleared = 0;
    worker = createWorker({
      llm: createLlmBackground({
        client: createLlmClient({ providers: {} }),
        tasks: [],
        usage: {
          status: async () => ({ block: null }),
          save: async (settings) => void saved.push(settings),
          clear: async () => void cleared++,
        },
      }),
    });
    expect(await ask({ type: 'llm-usage-status' }, POPUP)).toEqual({ ok: true, status: { block: null } });
    expect(await ask({ type: 'llm-usage-save', settings: DEFAULT_USAGE_SETTINGS }, POPUP)).toEqual({ ok: true });
    expect(saved).toEqual([DEFAULT_USAGE_SETTINGS]);
    const badOutput = {
      ...DEFAULT_USAGE_SETTINGS,
      limits: { ...DEFAULT_USAGE_SETTINGS.limits, output: { hour: 100, day: null } },
    };
    expect(await ask({ type: 'llm-usage-save', settings: badOutput }, POPUP)).toEqual({
      ok: false,
      reason: 'bad-limit',
      problem: { metric: 'output', window: 'hour' },
    });
    expect(await ask({ type: 'llm-usage-save', settings: { limits: {}, retentionDays: 7 } }, POPUP)).toEqual({
      ok: false,
      reason: 'bad-limit',
      problem: null,
    });
    expect(saved).toHaveLength(1);
    expect(await ask({ type: 'llm-usage-clear' }, POPUP)).toEqual({ ok: true });
    expect(cleared).toBe(1);
    expect(await ask({ type: 'llm-usage-clear' }, CONTENT)).toBe(NO_RESPONSE);
  });

  it('6.6b: 사용 기록을 못 읽거나 못 쓰면 error로 답한다', async () => {
    const fail = async () => {
      throw new Error('idb');
    };
    worker = createWorker({
      llm: createLlmBackground({
        client: createLlmClient({ providers: {} }),
        tasks: [],
        usage: { status: fail, save: fail, clear: fail },
      }),
    });
    const error = { ok: false, reason: 'error' };
    expect(await ask({ type: 'llm-usage-status' }, POPUP)).toEqual(error);
    expect(await ask({ type: 'llm-usage-save', settings: DEFAULT_USAGE_SETTINGS }, POPUP)).toEqual(error);
    expect(await ask({ type: 'llm-usage-clear' }, POPUP)).toEqual(error);
  });
});
