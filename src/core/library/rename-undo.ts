// 되돌리기(PLAN.md 12.4 7번, 6.8). 이름 변경 기록(rename-journal)을 읽어 실행 하나를 원래대로 돌린다.
// - 실행은 **가장 최근 것부터 차례로만** 되돌린다(사용자 결정 2026-12-06: 실행끼리 이어질 수 있다. 1회차 a→b, 2회차 b→c).
//   화면은 남은 실행 중 가장 최근 것에만 단추를 둔다. 실행 안에서도 나중에 적은 기록부터(열쇠 내림차순): 파일을 먼저 돌리고
//   그 뒤 새로 만든 폴더를 본다, 서로 이름을 바꾼 경우도 풀린다.
// - 다른 폴더를 고른 뒤의 기록(pickedAt이 다름)은 되돌리지 않는다(화면은 지우기만 보인다).
// - 덮어쓰지 않는다: 원래 이름에 다른 파일이 생겼으면 ` (2)`(renameEntry). 폴더는 찾기만 하고 만들지 않는다.
// - pending: 바꾸기 전에 적은 이름이라, "새 이름이 있다"만으로 바뀌었다고 보지 않고 원래 이름이 없어졌는지 함께 본다.
//   둘 다 있으면(복사 도중 멈춤 등) 아무것도 지우지 않고 알린다.
// - 새로 만든 폴더(op: mkdir)는 **비어 있을 때만** 지운다(.DS_Store 하나라도 있으면 남긴다). recursive로 지우지 않는다.
// - 파일을 찾지 못한 기록은 알리고 지운다(사용자 결정). 다시 해도 같은 실패(크롬이 막는 이름)도 알리고 지운다(남기면 최근 실행이
//   늘 비지 않아 그 전 실행에 닿지 못한다). 권한·사용 중 같은 그 밖의 실패는 남겨 다시 할 수 있게 한다.
// - 파일마다 권한을 다시 보고, 잃거나 기록을 못 지우거나 사용자가 멈추면 묶음을 멈춘다(runRenames와 같다).
import { listEntries, type DirLike, type FileLike } from './fs-handles';
import { classify, renameEntry, type RenameFailure } from './rename-exec';
import type { JournalEntry, JournalRecord } from './rename-journal';
import { nameKey, type NameLimits } from './rename-plan';

export interface UndoRun {
  runId: string;
  /** 이 실행의 기록, 나중에 적은 것부터 */
  records: JournalRecord[];
  /** 마지막으로 적은 시각(화면 표시용) */
  at: number;
}

/** 지금 고른 폴더의 실행들(가장 최근 것부터)과 다른 폴더의 기록 수 */
export function undoRuns(records: readonly JournalRecord[], pickedAt: number): { runs: UndoRun[]; others: number } {
  const runs = new Map<string, UndoRun>();
  let others = 0;
  for (const record of [...records].sort((a, b) => b.id - a.id)) {
    if (record.entry.pickedAt !== pickedAt) {
      others++;
      continue;
    }
    const run = runs.get(record.entry.runId);
    if (run) {
      run.records.push(record);
      run.at = Math.max(run.at, record.entry.at);
    } else runs.set(record.entry.runId, { runId: record.entry.runId, records: [record], at: record.entry.at });
  }
  return { runs: [...runs.values()], others };
}

export type UndoStatus =
  /** 원래 자리·이름으로 돌림(to: 실제 이름, counter: 원래 이름에 다른 것이 있어 번호를 붙임) */
  | 'restored'
  /** 바꾸지 않았거나 이미 돌려져 있음 */
  | 'nothing'
  /** 원래 이름과 새 이름이 둘 다 있다(복사 도중 멈춤 등). 건드리지 않았다 */
  | 'both'
  /** 파일이나 폴더를 찾지 못함 */
  | 'missing'
  /** 새로 만든 폴더를 지움 */
  | 'folder-removed'
  /** 새로 만든 폴더가 비어 있지 않아 남김 */
  | 'folder-kept'
  /** 원래 이름을 쓸 수 없어(크롬이 막는 이름) 돌리지 못함. 다시 해도 같으므로 기록을 지운다 */
  | 'unusable'
  /** 돌리지 못함(기록은 남는다) */
  | 'failed';

export interface UndoOutcome {
  id: number;
  entry: JournalEntry;
  status: UndoStatus;
  to?: string;
  counter?: boolean;
  reason?: RenameFailure;
}

export type UndoStop = 'permission' | 'journal' | 'aborted';

export interface UndoOptions {
  root: DirLike;
  journal: { drop(id: number): Promise<void> };
  limits: NameLimits;
  signal?: AbortSignal;
  onResult?(outcome: UndoOutcome): void;
}

type Found = { dir: DirLike } | 'missing' | { reason: RenameFailure };

/** 고른 폴더에서 경로를 따라 폴더를 찾는다(디스크 이름 그대로, 없으면 NFC·대소문자 무시). 만들지 않는다 */
async function walk(root: DirLike, path: readonly string[]): Promise<Found> {
  let dir = root;
  for (const segment of path) {
    let entries: [string, DirLike | FileLike][];
    try {
      entries = await listEntries(dir);
    } catch (error) {
      const reason = classify(error);
      return reason === 'not-found' ? 'missing' : { reason };
    }
    const dirs = entries.filter(([, handle]) => handle.kind === 'directory');
    const next = dirs.find(([name]) => name === segment) ?? dirs.find(([name]) => nameKey(name) === nameKey(segment));
    if (!next) return 'missing';
    dir = next[1] as DirLike;
  }
  return { dir };
}

async function hasFile(dir: DirLike, name: string): Promise<boolean> {
  return (await listEntries(dir)).some(([entry, handle]) => entry === name && handle.kind === 'file');
}

/** 기록 하나를 돌린다. drop: 기록을 지워도 되는가 */
async function undoOne(record: JournalRecord, options: UndoOptions): Promise<{ outcome: UndoOutcome; drop: boolean }> {
  const { id, entry } = record;
  const done = (status: UndoStatus, drop: boolean, extra: Partial<UndoOutcome> = {}) => ({
    outcome: { id, entry, status, ...extra },
    drop,
  });
  const failed = (reason: RenameFailure) =>
    reason === 'not-found'
      ? done('missing', true)
      : reason === 'name-not-allowed'
        ? done('unusable', true, { reason })
        : done('failed', false, { reason });
  const parent = await walk(options.root, entry.dir);
  if (parent === 'missing') return done('missing', true);
  if ('reason' in parent) return failed(parent.reason);

  if (entry.op === 'mkdir') {
    try {
      const found = (await listEntries(parent.dir)).find(([name]) => name === entry.to);
      if (!found || found[1].kind !== 'directory') return done('nothing', true);
      for await (const item of (found[1] as DirLike).entries()) {
        void item;
        return done('folder-kept', true);
      }
      await parent.dir.removeEntry(entry.to);
      return done('folder-removed', true);
    } catch (error) {
      return failed(classify(error));
    }
  }

  const current = entry.toDir ? await walk(options.root, entry.toDir) : parent;
  if (current === 'missing') return done('missing', true);
  if ('reason' in current) return failed(current.reason);
  // 같은 폴더에서 같은 이름(바꾸지 않은 줄)
  if (!entry.toDir && entry.to === entry.from) return done('nothing', true);
  let hasFrom: boolean;
  let hasTo: boolean;
  try {
    hasFrom = await hasFile(parent.dir, entry.from);
    hasTo = await hasFile(current.dir, entry.to);
  } catch (error) {
    return failed(classify(error));
  }
  if (!hasTo) return hasFrom ? done('nothing', true) : done('missing', true);
  if (hasFrom && entry.state === 'pending') return done('both', true);
  const result = await renameEntry(
    current.dir,
    entry.to,
    entry.from,
    options.limits,
    entry.toDir ? { dir: parent.dir, dirPath: entry.dir } : undefined,
  );
  if (!result.ok) return failed(result.reason);
  return done('restored', true, { to: result.to, counter: result.to !== entry.from });
}

/** 실행 하나를 되돌린다(records는 undoRuns의 차례: 나중에 적은 것부터). stopped가 있으면 그 이유로 남은 기록을 하지 않았다 */
export async function undoRun(
  run: Pick<UndoRun, 'records'>,
  options: UndoOptions,
): Promise<{ outcomes: UndoOutcome[]; stopped: UndoStop | null }> {
  const outcomes: UndoOutcome[] = [];
  for (const record of run.records) {
    if (options.signal?.aborted) return { outcomes, stopped: 'aborted' };
    let access: PermissionState | 'error';
    try {
      access = await options.root.queryPermission({ mode: 'readwrite' });
    } catch {
      access = 'error';
    }
    if (access !== 'granted') return { outcomes, stopped: 'permission' };
    const { outcome, drop } = await undoOne(record, options);
    outcomes.push(outcome);
    options.onResult?.(outcome);
    if (drop) {
      try {
        await options.journal.drop(record.id);
      } catch {
        return { outcomes, stopped: 'journal' };
      }
    }
    if (outcome.reason === 'permission') return { outcomes, stopped: 'permission' };
  }
  return { outcomes, stopped: null };
}
