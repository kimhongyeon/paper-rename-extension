// 6.7(PLAN.md 12.4 4번): 주제 폴더 분류의 순수 부분. 주제 폴더·넣을 파일 고르기, 묶음(크기 상한), 모델 답 → 폴더 key(규칙 조각과
// 어긋나면 버림), 처음 실패에서 멈춤, 규칙 결정과 합치기.
import { describe, expect, it, vi } from 'vitest';
import {
  classifyTopics,
  combineDecision,
  planTopicBatches,
  TOPIC_BATCH_MAX_CHARS,
  topicFolders,
  topicSignature,
  wantsTopic,
  type TopicFile,
  type TopicFolder,
} from './classify-topic';
import { ClassifyTopicInput, TOPIC_MAX_FOLDERS } from '../llm/tasks/classify-topic';
import type { TaskResponse } from '../pdf/resolve-bib';
import type { RuleDecision } from './classify-rules';

const folder = (path: string, samples: string[] = []): TopicFolder => ({
  key: path,
  dirPath: path ? path.split('/') : [],
  samples,
});
const file = (id: string, extra: Partial<TopicFile> = {}): TopicFile => ({
  id,
  title: `제목 ${id}`,
  dirPath: [],
  ...extra,
});

describe('주제 폴더·넣을 파일', () => {
  it('경로에 주제 조각이 있는 폴더만(고른 폴더·연도·유형 폴더는 빼고)', () => {
    const all = [folder(''), folder('2024'), folder('논문'), folder('논문/백제'), folder('신라'), folder('신라/2023')];
    expect(topicFolders(all).map((f) => f.key)).toEqual(['논문/백제', '신라', '신라/2023']);
  });

  it('제목이 있고 주제 폴더 밖에 있는 파일만', () => {
    expect(wantsTopic({ title: '가', dirPath: ['논문', '2024'] })).toBe(true);
    expect(wantsTopic({ title: '가', dirPath: [] })).toBe(true);
    expect(wantsTopic({ title: '가', dirPath: ['백제'] })).toBe(false);
    expect(wantsTopic({ title: ' ', dirPath: [] })).toBe(false);
  });

  it('폴더 목록(표본 포함)이 바뀌면 열쇠가 바뀐다', () => {
    expect(topicSignature([folder('백제', ['a.pdf'])])).not.toBe(topicSignature([folder('백제', ['b.pdf'])]));
    expect(topicSignature([folder('백제', ['a.pdf'])])).toBe(topicSignature([folder('백제', ['a.pdf'])]));
  });
});

describe('planTopicBatches', () => {
  it('파일 20개씩, 짧은 ID로 바꾸고, 입력 스키마를 통과한다', () => {
    const files = Array.from({ length: 45 }, (_, i) => file(`dir/${i}.pdf`, { year: '2021', journal: '학보' }));
    const plan = planTopicBatches([folder('백제', ['x.pdf']), folder('신라')], files);
    expect(plan.batches.map((b) => b.input.files.length)).toEqual([20, 20, 5]);
    expect([...plan.folders]).toEqual([
      ['d1', '백제'],
      ['d2', '신라'],
    ]);
    expect(plan.batches[2]?.files.get('f1')).toBe('dir/40.pdf');
    for (const batch of plan.batches) expect(ClassifyTopicInput.safeParse(batch.input).success).toBe(true);
    expect(plan.truncated).toBe(false);
  });

  it('주제 폴더가 상한보다 많으면 앞쪽만 보내고 알린다. 큰 목록은 표본·경로를 줄여 묶음이 상한 안에 든다', () => {
    const long = 'ㄱ'.repeat(150);
    const many = Array.from({ length: TOPIC_MAX_FOLDERS + 5 }, (_, i) =>
      folder(
        `${long}${i}/주제`,
        Array.from({ length: 5 }, () => `${'가'.repeat(110)}.pdf`),
      ),
    );
    const files = Array.from({ length: 20 }, (_, i) =>
      file(String(i), { title: '나'.repeat(300), journal: '다'.repeat(300) }),
    );
    const plan = planTopicBatches(many, files);
    expect(plan.truncated).toBe(true);
    expect(plan.folders.size).toBe(TOPIC_MAX_FOLDERS);
    for (const batch of plan.batches) {
      expect(JSON.stringify(batch.input).length).toBeLessThanOrEqual(TOPIC_BATCH_MAX_CHARS);
      expect(ClassifyTopicInput.safeParse(batch.input).success).toBe(true);
    }
    expect(plan.batches[0]?.input.folders[0]?.samples.length).toBeLessThan(5);
  });
});

describe('classifyTopics', () => {
  const reply = (items: { file: string; folder: string; reason?: string }[]): TaskResponse => ({
    ok: true,
    provider: 'openai',
    value: { items: items.map((item) => ({ reason: '', ...item })) },
  });

  it('폴더 ID를 자기 목록의 key로 바꾸고, 연도·유형 조각이 확실히 어긋나는 폴더는 버린다(모르는 값은 괜찮다)', async () => {
    const folders = [folder('백제/2021'), folder('신라'), folder('논문/고구려')];
    const runTask = vi.fn(async () =>
      reply([
        { file: 'f1', folder: 'd1', reason: '백제' },
        { file: 'f2', folder: 'd1' },
        { file: 'f3', folder: 'd3' },
        { file: 'f4', folder: 'none' },
        { file: 'f5', folder: 'd2', reason: '신라' },
      ]),
    );
    const result = await classifyTopics({
      folders,
      files: [
        file('a', { year: '2021' }),
        file('b', { year: '2020' }),
        file('c', { kind: 'report' }),
        file('d'),
        file('e'),
      ],
      runTask,
    });
    expect([...result.picks]).toEqual([
      ['a', { key: '백제/2021', reason: '백제' }],
      ['b', null],
      ['c', null],
      ['d', null],
      ['e', { key: '신라', reason: '신라' }],
    ]);
    expect(runTask).toHaveBeenCalledWith(
      'classify-topic',
      expect.objectContaining({ folders: expect.any(Array) }),
      undefined,
    );
    expect(result.stopped).toBeUndefined();
  });

  it.each([
    ['quota', 'quota'],
    ['locked', 'locked'],
    ['unsupported-language', 'needs-external'],
    ['not-configured', 'needs-external'],
    ['aborted', 'aborted'],
    ['invalid-output', 'error'],
  ])('실패 %s → 멈춤 %s, 남은 묶음은 보내지 않는다', async (reason, stop) => {
    const files = Array.from({ length: 25 }, (_, i) => file(String(i)));
    const runTask = vi
      .fn<(task: string, input: unknown) => Promise<TaskResponse>>()
      .mockResolvedValueOnce(reply([{ file: 'f1', folder: 'd1', reason: 'r' }]))
      .mockResolvedValue({ ok: false, reason });
    const onProgress = vi.fn();
    const result = await classifyTopics({ folders: [folder('백제')], files, runTask, onProgress });
    expect(runTask).toHaveBeenCalledTimes(2);
    expect(result.stopped).toEqual({ reason: stop, detail: reason });
    expect(result.picks.size).toBe(20);
    expect(result.picks.get('0')).toEqual({ key: '백제', reason: 'r' });
    expect(onProgress).toHaveBeenCalledWith(20, 25);
  });

  it('입력 한도를 넘으면(too-long) 반씩 나눠 다시 보내고, 파일 하나로도 넘으면 멈춘다', async () => {
    const files = Array.from({ length: 4 }, (_, i) => file(String(i)));
    const sizes: number[] = [];
    const runTask = vi.fn(async (_task: string, input: unknown): Promise<TaskResponse> => {
      const sent = (input as { files: { id: string }[] }).files;
      sizes.push(sent.length);
      if (sent.length > 1) return { ok: false, reason: 'too-long' };
      return reply(sent.map((f) => ({ file: f.id, folder: 'd1', reason: 'r' })));
    });
    const result = await classifyTopics({ folders: [folder('백제')], files, runTask });
    expect(sizes).toEqual([4, 2, 1, 1, 2, 1, 1]);
    expect(result.stopped).toBeUndefined();
    expect([...result.picks.keys()]).toEqual(['0', '1', '2', '3']);
    expect(result.picks.get('3')).toEqual({ key: '백제', reason: 'r' });

    const always = vi.fn(async (): Promise<TaskResponse> => ({ ok: false, reason: 'too-long' }));
    const stuck = await classifyTopics({ folders: [folder('백제')], files: files.slice(0, 2), runTask: always });
    expect(always).toHaveBeenCalledTimes(2);
    expect(stuck.stopped).toEqual({ reason: 'error', detail: 'too-long' });
  });

  it('멈춘 신호면 부르지 않는다', async () => {
    const controller = new AbortController();
    controller.abort();
    const runTask = vi.fn();
    const result = await classifyTopics({
      folders: [folder('백제')],
      files: [file('a')],
      runTask,
      signal: controller.signal,
    });
    expect(runTask).not.toHaveBeenCalled();
    expect(result.stopped?.reason).toBe('aborted');
  });
});

describe('combineDecision', () => {
  const rule: RuleDecision = { status: 'move', key: '2024', by: ['year'], preselect: true };
  it('AI가 주제를 정하지 못하면 규칙에 따른 제안을 유지한다', () => {
    expect(combineDecision(rule, null)).toBe(rule);
    expect(combineDecision(undefined, undefined)).toBeUndefined();
  });
  it('주제 분류를 요청한 경우 기존 폴더와 새 폴더를 구분하여 선택한다', () => {
    expect(combineDecision(rule, { key: '2024/백제', reason: '토기' })).toEqual({
      status: 'move',
      key: '2024/백제',
      by: ['topic'],
      preselect: true,
      reason: '토기',
    });
    expect(combineDecision(undefined, { key: '백제', create: true, reason: '토기' })).toEqual({
      status: 'create',
      parentKey: '',
      name: '백제',
      preselect: true,
    });
  });
});

it('같은 주제는 한 폴더에 모으고 기존 파일이나 경로와 충돌하는 이름은 만들지 않는다', async () => {
  const names = ['백제', '토기', 'Pottery', 'pottery', '../bad', '2024'];
  const result = await classifyTopics({
    folders: [folder('백제')],
    rootNames: ['백제', '토기'],
    files: names.map((_, i) => file(String(i))),
    runTask: async () => ({
      ok: true,
      provider: 'chrome-builtin',
      value: { items: names.map((name, i) => ({ file: 'f' + (i + 1), folder: 'new:' + name, reason: 'r' })) },
    }),
  });
  expect([...result.picks.values()]).toEqual([
    { key: '백제', reason: 'r' },
    null,
    { key: 'Pottery', reason: 'r', create: true },
    { key: 'Pottery', reason: 'r', create: true },
    null,
    null,
  ]);
});

it('부제는 300자로 제한하고 설명과 분류 항목이 없는 응답도 처리한다', async () => {
  const folders = [folder('백제')],
    files = [file('a', { subtitle: '가'.repeat(350) })];
  const runTask = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, value: { items: [{ file: 'f1', folder: 'd1' }] } })
    .mockResolvedValueOnce({ ok: true, value: null });
  const result = await classifyTopics({ folders, files, runTask });
  expect(runTask.mock.calls[0]![1].files[0].subtitle).toBe('가'.repeat(300));
  expect(result.picks.get('a')).toEqual({ key: '백제', reason: '' });
  expect((await classifyTopics({ folders, files, runTask })).picks.get('a')).toBeNull();
});

it('내장 모델이 지나치게 세분한 새 폴더는 공통 주제로 묶고 기존 항목과 충돌하면 유지한다', async () => {
  const names = ['백제 토기 제작', '백제 토기 유통', '신라 고분 금관', '신라 고분 묘제', '백제 성곽'];
  const result = await classifyTopics({
    folders: [],
    rootNames: ['백제 토기'],
    files: names.map((_, i) => file(String(i))),
    runTask: async () => ({
      ok: true,
      provider: 'chrome-builtin',
      value: { items: names.map((name, i) => ({ file: 'f' + (i + 1), folder: 'new:' + name, reason: '' })) },
    }),
  });
  expect([...result.picks.values()].map((p) => p?.key)).toEqual([
    '백제 토기 제작',
    '백제 토기 유통',
    '신라 고분',
    '신라 고분',
    '백제 성곽',
  ]);
});

it('공통 주제 뒤의 세부 이름이 없는 항목도 같은 폴더로 묶는다', async () => {
  const result = await classifyTopics({
    folders: [],
    rootNames: [],
    files: [file('1'), file('2')],
    runTask: async () => ({
      ok: true,
      provider: 'chrome-builtin',
      value: {
        items: [
          { file: 'f1', folder: 'new:신라 고분 금관', reason: '' },
          { file: 'f2', folder: 'new:신라 고분', reason: '' },
        ],
      },
    }),
  });
  expect([...result.picks.values()]).toEqual([
    { key: '신라 고분', reason: '', create: true },
    { key: '신라 고분', reason: '', create: true },
  ]);
});

it('기존 PDF 분류에서 보고서 부제까지 반영하고 반대쪽 경로를 고른 모델 답을 거부한다', async () => {
  const files = [
    file('a', { kind: 'report', title: '부여', subtitle: '발굴조사 보고서' }),
    file('b', { kind: 'report', title: '수질 조사 보고서' }),
  ];
  const folders = [folder('발굴조사보고서/부여'), folder('보고서/부여')];
  const input = planTopicBatches(folders, files).batches[0]!.input;
  expect(input.files.map((f) => f.category)).toEqual(['excavation', 'report']);
  const result = await classifyTopics({
    files,
    folders,
    runTask: async () => ({
      ok: true,
      provider: 'builtin',
      value: {
        items: [
          { file: 'f1', folder: 'd2' },
          { file: 'f2', folder: 'd1' },
        ],
      },
    }),
  });
  expect([...result.picks.values()]).toEqual([null, null]);
});

it.each([true, false])('새 주제의 공통 접두어로 두 보고서 유형을 합치지 않는다 (같은 답 %s)', async (same) => {
  const result = await classifyTopics({
    files: [
      file('a', { kind: 'report', title: '부여 유적' }),
      file('b', { kind: 'report', title: '부여 수질 조사' }),
      file('c', { kind: 'article' }),
    ],
    folders: [],
    rootNames: [],
    fresh: true,
    runTask: async () => ({
      ok: true,
      provider: 'builtin',
      value: {
        items: [
          { file: 'f1', folder: same ? 'new:부여 지역' : 'new:부여 지역 발굴' },
          { file: 'f2', folder: same ? 'new:부여 지역' : 'new:부여 지역 수질' },
          { file: 'f3', folder: 'new:부여 지역' },
        ],
      },
    }),
  });
  expect([...result.picks.values()].map((p) => p?.key)).toEqual(
    same ? [undefined, undefined, '부여 지역'] : ['부여 지역 발굴', '부여 지역 수질', '부여 지역'],
  );
});
