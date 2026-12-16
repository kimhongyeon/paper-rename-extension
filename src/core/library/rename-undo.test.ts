// @vitest-environment node
// 6.8(PLAN.md 12.4 7번): 되돌리기. 가짜 폴더는 APFS처럼 대소문자·NFC를 무시하고 move()가 덮어쓰며, removeEntry는 비어 있지 않은
// 폴더도 지운다(실제 크롬은 recursive 없이 거절한다 — 가짜가 더 위험하게 굴어야 "비어 있을 때만"을 증명한다).
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { DirLike } from './fs-handles';
import { runRenames, type RenameJob } from './rename-exec';
import { createRenameJournal, type JournalEntry, type JournalRecord } from './rename-journal';
import { undoRun, undoRuns, type UndoOutcome, type UndoRun } from './rename-undo';
import type { NameLimits } from './rename-plan';
import { createFakeFs, type FakeFsHooks } from '../../../tests/helpers/fake-fs';

const LIMITS: NameLimits = { maxChars: 180, maxBytes: 235 };

function fs(hooks: FakeFsHooks = {}) {
  const fake = createFakeFs(hooks);
  return { fake, root: fake.root as unknown as DirLike };
}

function domError(name: string) {
  const error = new Error(name);
  error.name = name;
  return error;
}

const entry = (patch: Partial<JournalEntry>): JournalEntry => ({
  runId: 'r1',
  pickedAt: 5,
  dir: [],
  from: 'a.pdf',
  to: 'b.pdf',
  state: 'done',
  at: 1,
  ...patch,
});

/** 기록(열쇠 차례로 1, 2, …)과 지운 열쇠 */
function records(...entries: JournalEntry[]) {
  const list: JournalRecord[] = entries.map((e, i) => ({ id: i + 1, entry: e }));
  const dropped: number[] = [];
  return {
    run: undoRuns(list, 5).runs[0] as UndoRun,
    dropped,
    journal: {
      async drop(id: number) {
        dropped.push(id);
      },
    },
  };
}

const brief = (outcomes: UndoOutcome[]) =>
  outcomes.map((o) => [o.id, o.status, ...(o.to ? [o.to] : []), ...(o.reason ? [o.reason] : [])]);

describe('undoRuns', () => {
  it('지금 폴더의 실행을 가장 최근 것부터, 실행 안은 나중에 적은 것부터. 다른 폴더 기록은 세기만', () => {
    const list: JournalRecord[] = [
      { id: 1, entry: entry({ runId: 'old', at: 10 }) },
      { id: 2, entry: entry({ runId: 'new', at: 20 }) },
      { id: 3, entry: entry({ runId: 'other', pickedAt: 4 }) },
      { id: 4, entry: entry({ runId: 'new', at: 30 }) },
    ];
    const { runs, others } = undoRuns(list, 5);
    expect(runs.map((r) => [r.runId, r.records.map((x) => x.id), r.at])).toEqual([
      ['new', [4, 2], 30],
      ['old', [1], 10],
    ]);
    expect(others).toBe(1);
  });
});

describe('undoRun', () => {
  it.each([
    ['NotFoundError', 'missing', null, true],
    ['NotAllowedError', 'failed', 'permission', false],
    ['InvalidStateError', 'failed', 'busy', false],
  ] as const)(
    '원래 폴더를 읽을 때 %s이면 파일을 건드리지 않고 기록 정책을 지킨다',
    async (error, status, reason, drop) => {
      const { fake, root } = fs();
      fake.put('sub/b.pdf', 'A');
      const broken: DirLike = {
        ...root,
        async *entries() {
          yield* [];
          throw domError(error);
        },
      };
      const { run, journal, dropped } = records(entry({ dir: ['sub'] }));
      const result = await undoRun(run, { root: broken, journal, limits: LIMITS });
      expect(result.outcomes[0]).toMatchObject({ status, ...(reason ? { reason } : {}) });
      expect(dropped).toEqual(drop ? [1] : []);
      expect(fake.read('sub/b.pdf')).toBe('A');
    },
  );

  it('이동된 폴더가 없어졌으면 원래 폴더를 건드리지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'KEEP');
    const { run, journal, dropped } = records(entry({ toDir: ['gone'] }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'missing']]);
    expect(fake.read('a.pdf')).toBe('KEEP');
    expect(dropped).toEqual([1]);
  });

  it.each([true, false])('이동된 폴더나 파일 목록을 읽지 못하면 기록을 남긴다 (이동: %s)', async (moved) => {
    const { fake, root } = fs();
    fake.put('b.pdf', 'A');
    const broken: DirLike = {
      ...root,
      async *entries() {
        yield* [];
        throw domError('InvalidStateError');
      },
    };
    const { run, journal, dropped } = records(entry(moved ? { toDir: ['new'] } : {}));
    const result = await undoRun(run, { root: broken, journal, limits: LIMITS });
    expect(result.outcomes[0]).toMatchObject({ status: 'failed', reason: 'busy' });
    expect(dropped).toEqual([]);
    expect(fake.read('b.pdf')).toBe('A');
  });

  it('폴더 권한 확인에 실패하면 파일이나 기록을 수정하지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf', 'A');
    const broken: DirLike = {
      ...root,
      queryPermission: async () => {
        throw new Error('permission check failed');
      },
    };
    const { run, journal, dropped } = records(entry({}));
    const result = await undoRun(run, { root: broken, journal, limits: LIMITS });
    expect(result).toEqual({ outcomes: [], stopped: 'permission' });
    expect(fake.read('b.pdf')).toBe('A');
    expect(dropped).toEqual([]);
  });

  it('같은 폴더 이름 바꾸기를 돌리고 기록을 지운다', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf', 'A');
    const { run, journal, dropped } = records(entry({}));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(result.stopped).toBeNull();
    expect(brief(result.outcomes)).toEqual([[1, 'restored', 'a.pdf']]);
    expect(fake.list()).toEqual(['a.pdf']);
    expect(fake.read('a.pdf')).toBe('A');
    expect(dropped).toEqual([1]);
  });

  it('원래 이름에 다른 파일이 생겼으면 덮어쓰지 않고 (2)', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf', 'MINE');
    fake.put('A.pdf', 'KEEP');
    const { run, journal } = records(entry({}));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(result.outcomes[0]).toMatchObject({ status: 'restored', to: 'a (2).pdf', counter: true });
    expect(fake.read('A.pdf')).toBe('KEEP');
    expect(fake.read('a (2).pdf')).toBe('MINE');
  });

  it('원래 이름이 길어도(이름 상한 넘음) 겹치지 않으면 그대로 돌린다', async () => {
    const { fake, root } = fs();
    const long = `${'가'.repeat(150)}.pdf`;
    fake.put('b.pdf', 'A');
    const { run, journal } = records(entry({ from: long }));
    await undoRun(run, { root, journal, limits: LIMITS });
    expect(fake.list()).toEqual([long]);
  });

  it('옮긴 파일은 원래 폴더로 돌린다(하위 폴더 이름은 대소문자가 달라도 찾는다)', async () => {
    const { fake, root } = fs();
    fake.put('Sub/a.pdf.keep', 'x');
    fake.put('논문/2024/b.pdf', 'A');
    const { run, journal } = records(entry({ dir: ['sub'], toDir: ['논문', '2024'] }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'restored', 'a.pdf']]);
    expect(fake.list('Sub')).toEqual(['a.pdf', 'a.pdf.keep']);
    expect(fake.list('논문/2024')).toEqual([]);
  });

  it('원래 폴더가 없어졌으면 만들지 않는다(찾지 못함, 기록은 지운다)', async () => {
    const { fake, root } = fs();
    fake.put('논문/b.pdf', 'A');
    const { run, journal, dropped } = records(entry({ dir: ['gone'], toDir: ['논문'] }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'missing']]);
    expect(fake.list()).toEqual(['논문']);
    expect(fake.list('논문')).toEqual(['b.pdf']);
    expect(dropped).toEqual([1]);
  });

  it('새 폴더는 파일을 돌린 뒤 비어 있으면 지운다', async () => {
    const { fake, root } = fs();
    fake.put('2025/b.pdf', 'A');
    const { run, journal, dropped } = records(
      entry({ op: 'mkdir', from: '2025', to: '2025' }),
      entry({ toDir: ['2025'] }),
    );
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([
      [2, 'restored', 'a.pdf'],
      [1, 'folder-removed'],
    ]);
    expect(fake.list()).toEqual(['a.pdf']);
    expect(dropped).toEqual([2, 1]);
  });

  it('새 폴더에 다른 것(.DS_Store 하나라도)이 있으면 남긴다', async () => {
    const { fake, root } = fs();
    fake.put('2025/.DS_Store', 'x');
    const { run, journal, dropped } = records(entry({ op: 'mkdir', from: '2025', to: '2025' }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'folder-kept']]);
    expect(fake.list('2025')).toEqual(['.DS_Store']);
    expect(dropped).toEqual([1]);
  });

  it('새 폴더 자리에 같은 이름의 파일이 있으면 건드리지 않는다', async () => {
    const { fake, root } = fs();
    fake.put('2025', 'file');
    const { run, journal } = records(entry({ op: 'mkdir', from: '2025', to: '2025' }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'nothing']]);
    expect(fake.read('2025')).toBe('file');
  });

  it('새 폴더를 지우지 못하면(사용 중) 기록을 남긴다', async () => {
    const { fake, root } = fs({ removeError: () => domError('NoModificationAllowedError') });
    fake.dir('2025');
    const { run, journal, dropped } = records(entry({ op: 'mkdir', from: '2025', to: '2025' }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'failed', 'busy']]);
    expect(dropped).toEqual([]);
  });

  describe('기록 상태와 디스크', () => {
    it('pending인데 원래 이름만 있다: 바꾸지 않았다(기록만 지운다)', async () => {
      const { fake, root } = fs();
      fake.put('a.pdf', 'A');
      const { run, journal, dropped } = records(entry({ state: 'pending' }));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([[1, 'nothing']]);
      expect(fake.list()).toEqual(['a.pdf']);
      expect(dropped).toEqual([1]);
    });

    it('pending이고 같은 폴더에서 같은 이름(바꾸지 않은 줄): 바꾸지 않았다', async () => {
      const { fake, root } = fs();
      fake.put('a.pdf', 'A');
      const { run, journal } = records(entry({ state: 'pending', to: 'a.pdf' }));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([[1, 'nothing']]);
      expect(fake.list()).toEqual(['a.pdf']);
    });

    it('pending인데 둘 다 있다: 아무것도 지우거나 옮기지 않고 알린다', async () => {
      const { fake, root } = fs();
      fake.put('a.pdf', 'A');
      fake.put('b.pdf', 'COPY');
      const { run, journal } = records(entry({ state: 'pending' }));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([[1, 'both']]);
      expect(fake.list()).toEqual(['a.pdf', 'b.pdf']);
    });

    it('pending이고 원래 이름이 없어지고 새 이름이 있다: 바뀐 것으로 보고 돌린다', async () => {
      const { fake, root } = fs();
      fake.put('b.pdf', 'A');
      const { run, journal } = records(entry({ state: 'pending' }));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([
        [1, 'restored', 'a.pdf'],
      ]);
    });

    it('pending이고 둘 다 없다(다른 번호가 붙었을 수 있다): 비슷한 이름을 찾지 않는다', async () => {
      const { fake, root } = fs();
      fake.put('b (2).pdf', 'A');
      const { run, journal } = records(entry({ state: 'pending' }));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([[1, 'missing']]);
      expect(fake.list()).toEqual(['b (2).pdf']);
    });

    it('done인데 새 이름은 없고 원래 이름이 있다: 이미 돌려져 있다', async () => {
      const { fake, root } = fs();
      fake.put('a.pdf', 'A');
      const { run, journal } = records(entry({}));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([[1, 'nothing']]);
    });

    it('done인데 둘 다 없다: 찾지 못함(기록은 지운다)', async () => {
      const { root } = fs();
      const { run, journal, dropped } = records(entry({}));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([[1, 'missing']]);
      expect(dropped).toEqual([1]);
    });

    it('done이고 원래 이름에 다른 파일이 있어도 새 이름이 있으면 (2)로 돌린다', async () => {
      const { fake, root } = fs();
      fake.put('a.pdf', 'OTHER');
      fake.put('b.pdf', 'A');
      const { run, journal } = records(entry({}));
      expect(brief((await undoRun(run, { root, journal, limits: LIMITS })).outcomes)).toEqual([
        [1, 'restored', 'a (2).pdf'],
      ]);
      expect(fake.read('a.pdf')).toBe('OTHER');
    });
  });

  it('서로 이름을 바꾼 경우도 나중 기록부터 풀린다', async () => {
    const { fake, root } = fs();
    // 실행: a.pdf → b.pdf(있던 b.pdf는 먼저 c.pdf로), 즉 기록 1: b→c, 기록 2: a→b
    fake.put('c.pdf', 'B');
    fake.put('b.pdf', 'A');
    const { run, journal } = records(entry({ from: 'b.pdf', to: 'c.pdf' }), entry({ from: 'a.pdf', to: 'b.pdf' }));
    await undoRun(run, { root, journal, limits: LIMITS });
    expect(fake.read('a.pdf')).toBe('A');
    expect(fake.read('b.pdf')).toBe('B');
    expect(fake.list()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('권한이 granted가 아니면 아무것도 하지 않고 멈춘다', async () => {
    const { fake, root } = fs({ permission: 'prompt' });
    fake.put('b.pdf');
    const { run, journal, dropped } = records(entry({}));
    expect(await undoRun(run, { root, journal, limits: LIMITS })).toEqual({ outcomes: [], stopped: 'permission' });
    expect(fake.list()).toEqual(['b.pdf']);
    expect(dropped).toEqual([]);
  });

  it('도중에 권한 오류가 나면 기록을 남기고 남은 것을 하지 않는다', async () => {
    const { fake, root } = fs({ moveError: () => domError('NotAllowedError') });
    fake.put('d.pdf');
    fake.put('b.pdf');
    const { run, journal, dropped } = records(entry({}), entry({ from: 'c.pdf', to: 'd.pdf' }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(result.stopped).toBe('permission');
    expect(brief(result.outcomes)).toEqual([[2, 'failed', 'permission']]);
    expect(dropped).toEqual([]);
  });

  it('되돌리는 동안 파일이 사라지면 찾지 못한 기록을 지우고 다음 작업을 계속한다', async () => {
    const { fake, root } = fs({
      moveError: (from) => (from === 'd.pdf' ? domError('NotFoundError') : null),
    });
    fake.put('d.pdf');
    fake.put('b.pdf', 'A');
    const { run, journal, dropped } = records(entry({}), entry({ from: 'c.pdf', to: 'd.pdf' }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(result.stopped).toBeNull();
    expect(brief(result.outcomes)).toEqual([
      [2, 'missing'],
      [1, 'restored', 'a.pdf'],
    ]);
    expect(dropped).toEqual([2, 1]);
    expect(fake.read('a.pdf')).toBe('A');
  });

  it('사용 중이면 그 기록은 남기고 다음으로 간다', async () => {
    const { fake, root } = fs({
      moveError: (from) => (from === 'd.pdf' ? domError('NoModificationAllowedError') : null),
    });
    fake.put('d.pdf');
    fake.put('b.pdf');
    const { run, journal, dropped } = records(entry({}), entry({ from: 'c.pdf', to: 'd.pdf' }));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(result.stopped).toBeNull();
    expect(brief(result.outcomes)).toEqual([
      [2, 'failed', 'busy'],
      [1, 'restored', 'a.pdf'],
    ]);
    expect(dropped).toEqual([1]);
  });

  it('원래 이름을 쓸 수 없으면(다시 해도 같다) 알리고 기록을 지워 그 전 실행을 막지 않는다', async () => {
    const { fake, root } = fs({ moveError: () => new TypeError('Name is not allowed.') });
    fake.put('b.pdf', 'A');
    const { run, journal, dropped } = records(entry({}));
    const result = await undoRun(run, { root, journal, limits: LIMITS });
    expect(brief(result.outcomes)).toEqual([[1, 'unusable', 'name-not-allowed']]);
    expect(fake.list()).toEqual(['b.pdf']);
    expect(dropped).toEqual([1]);
  });

  it('기록을 못 지우면 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf');
    fake.put('d.pdf');
    const { run } = records(entry({}), entry({ from: 'c.pdf', to: 'd.pdf' }));
    const result = await undoRun(run, {
      root,
      journal: {
        async drop() {
          throw new Error('db');
        },
      },
      limits: LIMITS,
    });
    expect(result.stopped).toBe('journal');
    expect(result.outcomes).toHaveLength(1);
    expect(fake.list()).toEqual(['b.pdf', 'c.pdf']);
  });

  it('취소하면 다음 기록 전에 멈춘다', async () => {
    const { fake, root } = fs();
    fake.put('b.pdf');
    fake.put('d.pdf');
    const controller = new AbortController();
    const { run, journal } = records(entry({}), entry({ from: 'c.pdf', to: 'd.pdf' }));
    const result = await undoRun(run, {
      root,
      journal,
      limits: LIMITS,
      signal: controller.signal,
      onResult: () => controller.abort(),
    });
    expect(result.stopped).toBe('aborted');
    expect(fake.list()).toEqual(['b.pdf', 'c.pdf']);
  });
});

describe('실행 → 되돌리기(실제 기록 저장소)', () => {
  it('이름 바꾸기·옮기기·새 폴더를 모두 원래대로 돌리고 기록이 빈다', async () => {
    const { fake, root } = fs();
    fake.put('a.pdf', 'A');
    fake.put('sub/b.pdf', 'B');
    fake.put('논문/x.pdf', 'X');
    const journal = createRenameJournal(new IDBFactory());
    const jobs: RenameJob[] = [
      { id: '1', dir: root, dirPath: [], current: 'a.pdf', desired: 'Alpha.pdf' },
      {
        id: '2',
        dir: fake.dir('sub') as unknown as DirLike,
        dirPath: ['sub'],
        current: 'b.pdf',
        desired: 'x.pdf',
        to: { dir: fake.dir('논문') as unknown as DirLike, dirPath: ['논문'] },
      },
      {
        id: '3',
        dir: root,
        dirPath: [],
        current: 'Alpha.pdf',
        desired: 'Alpha.pdf',
        createIn: { parent: root, parentPath: [], name: '2025' },
      },
    ];
    const ran = await runRenames(jobs, { root, journal, runId: 'run', pickedAt: 5, limits: LIMITS });
    expect(ran.outcomes.every((o) => o.ok)).toBe(true);
    expect(fake.list()).toEqual(['2025', 'sub', '논문']);
    expect(fake.list('논문')).toEqual(['x (2).pdf', 'x.pdf']);

    const { runs } = undoRuns(await journal.records(), 5);
    const result = await undoRun(runs[0] as UndoRun, { root, journal, limits: LIMITS });
    expect(result.stopped).toBeNull();
    expect(fake.list()).toEqual(['a.pdf', 'sub', '논문']);
    expect(fake.read('a.pdf')).toBe('A');
    expect(fake.read('sub/b.pdf')).toBe('B');
    expect(fake.list('논문')).toEqual(['x.pdf']);
    expect(await journal.records()).toEqual([]);
  });

  it('trimRuns는 가장 최근 실행만 남긴다', async () => {
    const journal = createRenameJournal(new IDBFactory());
    for (const runId of ['r1', 'r2', 'r1', 'r3']) await journal.begin({ ...entry({ runId }) });
    expect(await journal.trimRuns(2)).toBe(1);
    expect((await journal.records()).map((r) => [r.id, r.entry.runId])).toEqual([
      [1, 'r1'],
      [3, 'r1'],
      [4, 'r3'],
    ]);
  });
});
