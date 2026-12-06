// @vitest-environment node
// 6.10(PLAN.md 6단계 완료 기준 2): 덮어쓰기·삭제가 일어나지 않음을 여러 경우를 섞어 보인다. 가짜 폴더는 APFS + 크롬처럼
// 위험하게 군다(대소문자·NFC 무시, move·create:true가 덮어씀, removeEntry가 비어 있지 않은 폴더도 지움).
// 정해진 씨앗으로 실행 두 번(이름 바꾸기·옮기기·새 폴더, 겹치는 이름·크롬이 막는 이름)을 만들고, 실패 흉내(move 없음·move 실패·
// 원본 못 지움·복사 망침·move가 사본만 만듦)를 섞는다.
// - 파일마다 내용이 다르다: 원래 내용은 모두 어딘가에 남고, 어떤 파일도 원래 내용이 아닌 것(빈 것·망친 것)이 되지 않는다.
// - 되돌리기 전에 모든 폴더에 다른 파일(.DS_Store)을 두어, 비어 있지 않은 폴더를 지우지 않음도 본다.
// - 실패 흉내가 없으면 최근 실행부터 모두 되돌린 뒤 이름·내용·폴더가 처음과 똑같다(새 폴더도 지워진다).
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { DirLike } from '../../../src/core/library/fs-handles';
import { runRenames, type RenameJob } from '../../../src/core/library/rename-exec';
import { createRenameJournal } from '../../../src/core/library/rename-journal';
import { normalizeNewName, type NameLimits } from '../../../src/core/library/rename-plan';
import { undoRun, undoRuns } from '../../../src/core/library/rename-undo';
import { createFakeFs, type FakeFsHooks } from '../../helpers/fake-fs';

const LIMITS: NameLimits = { maxChars: 60, maxBytes: 90 };

/** 작은 의사 난수(mulberry32) */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T,
    chance: (p: number) => next() < p,
  };
}

const SEED_FILES = [
  'a.pdf',
  'b.pdf',
  'Alpha.pdf',
  '한글.pdf',
  'c.pdf',
  'sub/d.pdf',
  'sub/ALPHA.pdf',
  '논문/e.pdf',
  '논문/2024/f.pdf',
  '논문/2024/b.pdf',
];
const FOLDERS = ['', 'sub', '논문', '논문/2024'];
// 서지에서 온 제목 흉내: 겹치는 이름(대소문자·NFD), 상위 폴더·구분자·끝 점·예약 이름·긴 이름
const TITLES = [
  'alpha',
  'ALPHA',
  'b',
  'B',
  '한글'.normalize('NFD'),
  '../../escape',
  'a/b',
  '..',
  'x.',
  'CON',
  ' ',
  '가'.repeat(50),
  'new name',
  'New Name',
  'd',
];
const HOOKS: FakeFsHooks[] = [
  {},
  {},
  { noMove: true },
  { moveError: () => Object.assign(new Error('x'), { name: 'InvalidStateError' }) },
  { removeError: () => Object.assign(new Error('x'), { name: 'NoModificationAllowedError' }) },
  { noMove: true, corruptWrite: true },
  { moveCopies: true },
];

type Snapshot = Record<string, string>;

/** 폴더 전체: 파일은 내용, 폴더는 끝에 '/' */
function snapshot(fake: ReturnType<typeof createFakeFs>, path = ''): Snapshot {
  const out: Snapshot = {};
  for (const name of fake.list(path)) {
    const full = path ? `${path}/${name}` : name;
    const content = fake.read(full);
    if (content === null) {
      out[`${full}/`] = '';
      Object.assign(out, snapshot(fake, full));
    } else out[full] = content;
  }
  return out;
}

const filesOf = (snap: Snapshot) => Object.entries(snap).filter(([path]) => !path.endsWith('/'));

function scenario(seed: number, hooks: FakeFsHooks) {
  const random = rng(seed);
  const fake = createFakeFs(hooks);
  for (const path of SEED_FILES) fake.put(path, `content:${path}`);
  const root = fake.root as unknown as DirLike;
  const original = snapshot(fake);
  const contents = new Set(filesOf(original).map(([, content]) => content));
  const dir = (path: string) => (path ? (fake.dir(path) as unknown as DirLike) : root);
  const split = (path: string) => (path ? path.split('/') : []);

  /** 지금 있는 PDF 가운데 몇 개를 골라 일을 만든다 */
  function jobs(run: number): RenameJob[] {
    const now = filesOf(snapshot(fake)).map(([path]) => path);
    const list: RenameJob[] = [];
    for (const path of now) {
      if (!random.chance(0.6)) continue;
      const parts = path.split('/');
      const current = parts.pop() as string;
      const from = parts.join('/');
      const desired = normalizeNewName(random.pick(TITLES), LIMITS);
      if (!desired) continue;
      const job: RenameJob = { id: `${run}-${list.length}`, dir: dir(from), dirPath: split(from), current, desired };
      const move = random.next();
      if (move < 0.3) {
        const target = random.pick(FOLDERS.filter((folder) => folder !== from));
        job.to = { dir: dir(target), dirPath: split(target) };
      } else if (move < 0.4) {
        const parent = random.pick(FOLDERS);
        job.createIn = { parent: dir(parent), parentPath: split(parent), name: random.pick(['2025', '2025', 'B']) };
      }
      list.push(job);
    }
    return list;
  }

  return { fake, root, original, contents, jobs };
}

function expectSafe(fake: ReturnType<typeof createFakeFs>, contents: Set<string>, label: string) {
  const files = filesOf(snapshot(fake));
  const seen = new Set(files.map(([, content]) => content));
  // 원래 내용이 모두 남았다(덮어쓰기·지우기 없음)
  for (const content of contents) expect(seen.has(content), `${label}: 잃은 내용 ${content}`).toBe(true);
  // 원래 내용이 아닌 파일이 없다(빈 복사본·망친 복사본이 남지 않음)
  for (const [path, content] of files) expect(contents.has(content), `${label}: ${path}의 내용 ${content}`).toBe(true);
}

const SEEDS = Array.from({ length: 24 }, (_, i) => 1000 + i);

describe('덮어쓰기·삭제 없음(6.10)', () => {
  it.each(SEEDS)(
    '씨앗 %i: 실패 흉내를 섞어도 원래 내용을 잃거나 바꾸지 않는다(실행 두 번 → 되돌리기)',
    async (seed) => {
      const hooks = HOOKS[seed % HOOKS.length] as FakeFsHooks;
      const { fake, root, contents, jobs } = scenario(seed, hooks);
      const journal = createRenameJournal(new IDBFactory());
      for (const run of [1, 2]) {
        await runRenames(jobs(run), { root, journal, runId: `run${run}`, pickedAt: 7, limits: LIMITS });
        expectSafe(fake, contents, `seed ${seed} run ${run}`);
      }
      // 되돌리기 전에 모든 폴더(새로 만든 폴더 포함)에 다른 프로그램의 파일을 둔다: 비어 있지 않은 폴더를 지우면 잃는다
      for (const path of Object.keys(snapshot(fake)).filter((entry) => entry.endsWith('/'))) {
        fake.put(`${path}.DS_Store`, `foreign:${path}`);
        contents.add(`foreign:${path}`);
      }
      for (const undo of undoRuns(await journal.records(), 7).runs) {
        await undoRun(undo, { root, journal, limits: LIMITS });
        expectSafe(fake, contents, `seed ${seed} undo`);
      }
    },
  );

  it.each(SEEDS)('씨앗 %i: 실패 흉내가 없으면 모두 되돌린 뒤 처음과 똑같다', async (seed) => {
    const { fake, root, original, jobs } = scenario(seed, {});
    const journal = createRenameJournal(new IDBFactory());
    let changed = 0;
    for (const run of [1, 2]) {
      const result = await runRenames(jobs(run), { root, journal, runId: `run${run}`, pickedAt: 7, limits: LIMITS });
      expect(result.stopped, `seed ${seed}`).toBeNull();
      changed += result.outcomes.filter((outcome) => outcome.ok).length;
    }
    expect(changed, `seed ${seed}: 바꾼 것이 있어야 시험이 뜻이 있다`).toBeGreaterThan(0);
    const { runs } = undoRuns(await journal.records(), 7);
    for (const undo of runs) {
      const result = await undoRun(undo, { root, journal, limits: LIMITS });
      expect(result.stopped, `seed ${seed}`).toBeNull();
    }
    expect(snapshot(fake), `seed ${seed}`).toEqual(original);
    expect(await journal.records(), `seed ${seed}`).toEqual([]);
  });
});
