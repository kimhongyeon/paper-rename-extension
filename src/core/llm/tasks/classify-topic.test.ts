// 6.7(PLAN.md 12.4 4번): 주제 폴더 분류 작업. 모델은 입력에 있는 폴더 ID 또는 none만 낼 수 있고,
// 항목 하나가 틀려도 묶음 전체를 버리지 않는다(빠지거나 겹치거나 모르는 것은 none·버림).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createLlmClient } from '../client';
import { DOCUMENT_OPEN } from '../prompt';
import { runLlmTask } from '../run-task';
import { LLM_TASKS } from '.';
import {
  classifyTopic,
  ClassifyTopicInput,
  ClassifyTopicOutput,
  TOPIC_REASON_MAX,
  topicName,
  topicPicks,
  type ClassifyTopicInput as Input,
} from './classify-topic';
import { fakeProvider } from '../../../../tests/helpers/fake-llm';

const INPUT: Input = {
  folders: [
    { id: 'd1', path: '백제/토기', samples: ['한성기 토기 편년.pdf'] },
    { id: 'd2', path: '신라/고분', samples: [] },
  ],
  files: [
    { id: 'f1', title: '풍납토성 출토 토기 연구', year: '2021', journal: '한국고고학보' },
    { id: 'f2', title: '경주 대릉원 적석목곽묘', category: 'excavation' },
    { id: 'f3', title: '구석기 석기 제작' },
  ],
};

async function run(reply: string) {
  const builtin = fakeProvider({ kind: 'external', replies: [reply], maxInputTokens: 100_000 });
  const client = createLlmClient({ providers: { external: builtin } });
  return { result: await runLlmTask(client, LLM_TASKS, { task: 'classify-topic', input: INPUT }), builtin };
}

describe('classify-topic', () => {
  it('입력 차례로 파일마다 하나: 있는 폴더 ID만, 모르면 none(근거 비움)', async () => {
    const { result, builtin } = await run(
      JSON.stringify({
        items: [
          { file: 'f2', folder: 'd2', reason: '신라 고분' },
          { file: 'f1', folder: 'd1', reason: '백제 토기\n연구' },
          { file: 'f3', folder: 'none', reason: '맞는 폴더 없음' },
        ],
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        items: [
          { file: 'f1', folder: 'd1', reason: '백제 토기 연구' },
          { file: 'f2', folder: 'd2', reason: '신라 고분' },
          { file: 'f3', folder: 'none', reason: '' },
        ],
      },
    });
    // 폴더 이름·표본·서지는 구분자 안에 원문 그대로, 틀은 영어
    const prompt = builtin.calls[0]?.prompt ?? '';
    expect(prompt.split(DOCUMENT_OPEN)).toHaveLength(3);
    expect(prompt).toContain('d1: 백제/토기 | files: 한성기 토기 편년.pdf');
    expect(prompt).toContain('f1: 풍납토성 출토 토기 연구 | journal: 한국고고학보 | year: 2021');
    expect(prompt).toContain('category: excavation');
    expect(builtin.calls[0]?.system).toContain('Separate excavation reports from general reports');
    expect(builtin.calls[0]?.system).not.toMatch(/[가-힣]/);
    expect(builtin.calls[0]?.task).toBe('classify-topic');
  });

  it('지어낸 폴더·모르는 파일·겹친 답은 묶음을 버리지 않고 none·버림으로 다룬다', async () => {
    const { result } = await run(
      JSON.stringify({
        items: [
          { file: 'f1', folder: '백제/토기', reason: '경로를 글로 씀' },
          { file: 'f9', folder: 'd1', reason: '없는 파일' },
          { file: 'f2', folder: 'd2', reason: 'x'.repeat(500) },
          { file: 'f2', folder: 'd1', reason: '두 번째 답' },
        ],
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        items: [
          { file: 'f1', folder: 'none', reason: '' },
          { file: 'f2', folder: 'd2', reason: 'x'.repeat(TOPIC_REASON_MAX) },
          { file: 'f3', folder: 'none', reason: '' },
        ],
      },
    });
  });

  it('모양이 틀린 답은 그 묶음만 쓸 수 없는 답(invalid-output). 출력 JSON 스키마에 default 같은 낯선 칸이 없다', async () => {
    const { result } = await run(JSON.stringify({ items: [{ file: 3, folder: ['d1'] }] }));
    expect(result).toEqual({ ok: false, reason: 'invalid-output' });
    const schema = JSON.stringify(z.toJSONSchema(ClassifyTopicOutput));
    expect(schema).not.toMatch(/"default"|"maxItems"/);
  });

  it('입력: 폴더·파일 ID 모양, 수 상한, 빈 목록은 받지 않는다', () => {
    expect(ClassifyTopicInput.safeParse(INPUT).success).toBe(true);
    expect(ClassifyTopicInput.safeParse({ ...INPUT, folders: [] }).success).toBe(false);
    expect(ClassifyTopicInput.safeParse({ ...INPUT, files: [{ id: 'x1', title: 't' }] }).success).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `f${i}`, title: 't' }));
    expect(ClassifyTopicInput.safeParse({ ...INPUT, files: many }).success).toBe(false);
    expect(classifyTopic.provider).toBeUndefined();
  });
});

it('내장 모델의 생성 후보는 이번 묶음의 파일·폴더 ID와 none으로 제한한다', async () => {
  const builtin = fakeProvider({ replies: ['{"items":[]}'] });
  const client = createLlmClient({ providers: { builtin } });
  const input = { ...INPUT, files: [INPUT.files[1]] };
  await runLlmTask(client, LLM_TASKS, { task: 'classify-topic', input });
  expect(builtin.calls[0]?.jsonSchema).toMatchObject({
    properties: {
      items: {
        items: {
          properties: {
            file: { enum: ['f2'] },
            folder: { enum: ['d1', 'd2', 'none'] },
          },
        },
      },
    },
  });
  const { builtin: external } = await run('{"items":[]}');
  expect(external.calls[0]?.jsonSchema).toEqual(z.toJSONSchema(ClassifyTopicOutput));
});

it('새 주제는 명시적으로 허용한 경우에만 안전한 한 단계 이름으로 받는다', async () => {
  const folders = ['new:백제 토기', 'new:../escape', 'new:CON'];
  const answer = JSON.stringify({
    items: folders.map((folder, i) => ({ file: 'f' + (i + 1), folder, reason: 'test' })),
  });
  const builtin = fakeProvider({ replies: [answer, answer] });
  const client = createLlmClient({ providers: { builtin } });
  for (const allowNew of [true, false]) {
    const response = await runLlmTask(client, LLM_TASKS, {
      task: 'classify-topic',
      input: { ...INPUT, allowNew, folders: allowNew ? [] : INPUT.folders },
    });
    expect(response).toMatchObject({
      ok: true,
      value: { items: [{ folder: allowNew ? 'new:백제 토기' : 'none' }, { folder: 'none' }, { folder: 'none' }] },
    });
  }
});

it('새 폴더 접두사가 없는 직접 입력은 거절하고 모델의 일반 이름 응답은 정규화한다', () => {
  expect(topicName('백제 토기')).toBeNull();
  expect(
    topicPicks(
      { items: [{ file: 'f1', folder: '백제 토기', reason: '주제' }] },
      { ...INPUT, folders: [], allowNew: true },
    ).items[0],
  ).toEqual({ file: 'f1', folder: 'new:백제 토기', reason: '' });
});
