// 5.1(PLAN.md 11.3): llm-run 처리. 작업 찾기, 입력 검증, 늘 사용자 실행, 후처리.
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { LlmClient, LlmRequest } from '../../../src/core/llm/client';
import { untrusted } from '../../../src/core/llm/prompt';
import { runLlmTask } from '../../../src/core/llm/run-task';
import { defineTask } from '../../../src/core/llm/tasks/task';
import { LLM_TASKS } from '../../../src/core/llm/tasks';

const echo = defineTask({
  name: 'echo-title',
  input: z.object({ text: z.string().max(100) }),
  output: z.object({ title: z.string() }),
  system: 'Return the title.',
  buildPrompt: (input) => untrusted(input.text),
  postProcess: (value) => (value.title.trim() ? { title: value.title.trim() } : null),
});

function spyClient(reply: Awaited<ReturnType<LlmClient['generateObject']>>) {
  const generateObject = vi.fn(async (_req: LlmRequest<unknown>) => reply);
  const client: LlmClient = {
    status: async () => ({
      available: true,
      externalAvailable: false,
      provider: 'chrome-builtin',
      capabilities: { vision: false, maxInputTokens: 1 },
    }),
    generateObject: generateObject as LlmClient['generateObject'],
  };
  return { client, generateObject };
}

describe('runLlmTask', () => {
  it('등록된 작업(5.3: 서지 추출, 5.5: 어댑터 학습, 5.6: 자연어 프리셋, 6.4: PDF 서지·스캔본 OCR, 6.7: 주제 폴더 분류)', () => {
    expect(LLM_TASKS.map((task) => task.name)).toEqual([
      'extract-bib',
      'learn-adapter',
      'nl-preset',
      'pdf-bib',
      'ocr-bib',
      'classify-topic',
    ]);
  });

  it('6.4: 작업의 이미지를 넘기고, 외부 전용 작업은 메시지의 prefer와 상관없이 외부로 보낸다', async () => {
    const image = defineTask({
      name: 'image-title',
      input: z.object({ base64: z.string() }),
      output: z.object({ title: z.string() }),
      system: 'Read the title.',
      provider: 'external',
      buildPrompt: () => 'Read it.',
      images: (input) => [{ mediaType: 'image/png', base64: input.base64 }],
    });
    const { client, generateObject } = spyClient({ ok: true, value: { title: 'x' }, provider: 'openai' });
    await runLlmTask(client, [image], { task: 'image-title', input: { base64: 'AAAA' }, prefer: 'default' });
    expect(generateObject.mock.calls[0]?.[0]).toMatchObject({
      images: [{ mediaType: 'image/png', base64: 'AAAA' }],
      prefer: 'external',
    });
    await runLlmTask(client, [echo], { task: 'echo-title', input: { text: 'x' } });
    expect(generateObject.mock.calls[1]?.[0]).not.toHaveProperty('images');
    expect(generateObject.mock.calls[1]?.[0]).not.toHaveProperty('prefer');
  });

  it('모르는 작업·맞지 않는 입력은 모델을 부르지 않는다', async () => {
    const { client, generateObject } = spyClient({ ok: true, value: { title: 'x' }, provider: 'chrome-builtin' });
    expect(await runLlmTask(client, [echo], { task: 'nope', input: {} })).toEqual({
      ok: false,
      reason: 'unknown-task',
    });
    expect(await runLlmTask(client, [echo], { task: 'echo-title', input: { text: 1 } })).toEqual({
      ok: false,
      reason: 'invalid-input',
    });
    expect(await runLlmTask(client, [echo], { task: 'echo-title', input: { text: 'x'.repeat(101) } })).toEqual({
      ok: false,
      reason: 'invalid-input',
    });
    expect(generateObject).not.toHaveBeenCalled();
  });

  it('늘 사용자 실행으로 부르고(메시지의 trigger는 보지 않는다) 작업의 스키마·프롬프트를 넘긴다', async () => {
    const { client, generateObject } = spyClient({
      ok: true,
      value: { title: '  Roman Concrete ' },
      provider: 'openai',
    });
    const payload = { task: 'echo-title', input: { text: 'page' }, prefer: 'external' as const, trigger: 'auto' };
    expect(await runLlmTask(client, [echo], payload)).toEqual({
      ok: true,
      value: { title: 'Roman Concrete' },
      provider: 'openai',
    });
    const req = generateObject.mock.calls[0]?.[0];
    expect(req).toMatchObject({
      task: 'echo-title',
      trigger: 'user',
      prefer: 'external',
      system: 'Return the title.',
      prompt: untrusted('page'),
    });
    expect(req?.schema).toBe(echo.output);
  });

  it('후처리가 null이면 invalid-output, 모델 실패는 그 이유 그대로', async () => {
    expect(
      await runLlmTask(spyClient({ ok: true, value: { title: '  ' }, provider: 'chrome-builtin' }).client, [echo], {
        task: 'echo-title',
        input: { text: 'p' },
      }),
    ).toEqual({ ok: false, reason: 'invalid-output' });
    expect(
      await runLlmTask(spyClient({ ok: false, reason: 'needs-download' }).client, [echo], {
        task: 'echo-title',
        input: { text: 'p' },
      }),
    ).toEqual({ ok: false, reason: 'needs-download' });
  });
});
