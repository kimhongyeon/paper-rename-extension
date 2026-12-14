// 5.1(PLAN.md 11.3): llm-run 처리. 작업 찾기, 입력 검증, 늘 사용자 실행, 후처리.
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fakeProvider } from '../../helpers/fake-llm';
import { createLlmClient, type LlmClient, type LlmRequest } from '../../../src/core/llm/client';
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

describe('내장 모델의 서지 원문 대조 재시도', () => {
  const title = '김해 봉황동 유적 정밀발굴조사 보고서';
  const input = { text: title + '\n조사기관: (재)가야문물연구원\n발간연도: 2022' };
  const invalid = JSON.stringify({ title: '해당없음', authors: ['가야문물연구원'], year: '2022' });
  const valid = JSON.stringify({ title, authors: [], year: '2022' });
  it.each(['extract-bib', 'pdf-bib'])('%s에서 제목과 저자가 모두 탈락할 때만 한 번 더 부른다', async (task) => {
    const builtin = fakeProvider({ replies: [invalid, valid] });
    const client = createLlmClient({ providers: { builtin } });
    expect(await runLlmTask(client, LLM_TASKS, { task, input })).toMatchObject({
      ok: true,
      value: { title, authors: [] },
    });
    expect(builtin.calls).toHaveLength(2);
    expect(builtin.calls[1]).toEqual(builtin.calls[0]);
  });
  it.each([invalid, 'bad json'])('형식 실패와 대조 실패가 섞여도 두 번을 넘지 않는다 (%#)', async (first) => {
    const builtin = fakeProvider({ replies: [first, invalid, valid] });
    const client = createLlmClient({ providers: { builtin } });
    expect(await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input }, undefined, 'auto')).toEqual({
      ok: false,
      reason: 'invalid-output',
    });
    expect(builtin.calls).toHaveLength(2);
  });
  it('유효한 일부 서지와 외부 모델의 대조 실패, 다른 작업은 다시 부르지 않는다', async () => {
    const builtin = fakeProvider({
      replies: [JSON.stringify({ title, authors: ['가야문물연구원'] }), JSON.stringify({ title: '' })],
    });
    const client = createLlmClient({ providers: { builtin } });
    expect(await runLlmTask(client, LLM_TASKS, { task: 'extract-bib', input })).toMatchObject({
      ok: true,
      value: { title, authors: [] },
    });
    expect(builtin.calls).toHaveLength(1);
    expect(await runLlmTask(client, [echo], { task: echo.name, input })).toEqual({
      ok: false,
      reason: 'invalid-output',
    });
    expect(builtin.calls).toHaveLength(2);
    const external = fakeProvider({ kind: 'external', replies: [invalid, valid] });
    expect(
      await runLlmTask(createLlmClient({ providers: { external } }), LLM_TASKS, { task: 'extract-bib', input }),
    ).toEqual({ ok: false, reason: 'invalid-output' });
    expect(external.calls).toHaveLength(1);
  });
});
