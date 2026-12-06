// 폴더 정리의 이름 바꾸기 실행(PLAN.md 12.1 결과·12.4 안전장치, 6.5).
// - 덮어쓰지 않는다: 바꾸기 직전에 폴더를 다시 읽어 NFC + 대소문자 무시로 같은 이름이 있으면 ` (2)`…(move()·create:true는
//   같은 이름을 경고 없이 덮어쓴다). 그 사이 다른 프로그램이 같은 이름을 만들 틈은 남는다(기록).
// - 기본은 move(). 없거나 실패하면(권한·없음·막힌 이름·사용 중 말고) 복사 → 크기·SHA-256 확인 → 원본 제거. 확인에 실패하거나 원본을 지우지 못하면 복사본을
//   지우고 원본은 그대로 둔다(삭제하지 않는다).
// - 새 이름은 폴더를 다시 읽어 디스크 이름으로 돌려준다(handle.name은 넘긴 문자열 그대로라 쓰지 않는다).
// - 묶음: 파일마다 권한을 보고, 바꾸기 전에 기록(pending)을 적는다. 권한을 잃거나 기록을 못 적으면 멈춘다. 파일 하나의 실패
//   (다른 프로그램이 연 파일 등)는 그 줄에 적고 다음 파일로 간다(M65 ④).
import { errorName, listEntries, type DirLike, type FileLike } from './fs-handles';
import { nameKey, uniqueName, type NameLimits } from './rename-plan';
import type { RenameJournal } from './rename-journal';

export type RenameFailure =
  'unchanged' | 'not-found' | 'name-not-allowed' | 'verify-failed' | 'busy' | 'permission' | 'error';

export type RenameResult =
  | { ok: true; from: string; to: string; method: 'move' | 'copy'; counter: boolean }
  | { ok: false; reason: RenameFailure };

async function sha256(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

function classify(error: unknown): RenameFailure {
  const name = errorName(error);
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission';
  if (name === 'NotFoundError') return 'not-found';
  if (error instanceof TypeError) return 'name-not-allowed';
  if (name === 'NoModificationAllowedError' || name === 'InvalidStateError' || name === 'InvalidModificationError')
    return 'busy';
  return 'error';
}

/** 지금 이름이 아닌 항목들의 열쇠(파일·폴더 모두) */
function takenBy(entries: [string, unknown][], current: string): Set<string> {
  return new Set(entries.filter(([name]) => name !== current).map(([name]) => nameKey(name)));
}

/** 바뀌었는지 폴더를 다시 읽어 본다. 새 이름(디스크)을 돌려주고, 원래 이름이 남았거나 새 이름이 없으면 null */
async function landed(dir: DirLike, current: string, target: string): Promise<string | null> {
  const entries = await listEntries(dir);
  if (entries.some(([name]) => name === current)) return null;
  const found = entries.find(([name]) => nameKey(name) === nameKey(target));
  return found ? found[0] : null;
}

const fail = (reason: RenameFailure): RenameResult => ({ ok: false, reason });

/** 폴더 안의 파일 하나의 이름을 바꾼다(같은 폴더 안에서만) */
export async function renameEntry(
  dir: DirLike,
  current: string,
  desired: string,
  limits: NameLimits,
): Promise<RenameResult> {
  if (nameKey(desired) === nameKey(current)) return fail('unchanged');
  let entries: [string, DirLike | FileLike][];
  try {
    entries = await listEntries(dir);
  } catch (error) {
    return fail(classify(error));
  }
  const source = entries.find(([name, handle]) => name === current && handle.kind === 'file');
  if (!source) return fail('not-found');
  const file = source[1] as FileLike;
  if (typeof file.move === 'function') {
    const target = uniqueName(desired, takenBy(entries, current), limits);
    try {
      await file.move(target);
      const to = await landed(dir, current, target);
      return to ? { ok: true, from: current, to, method: 'move', counter: target !== desired } : fail('error');
    } catch (error) {
      const reason = classify(error);
      if (reason === 'permission' || reason === 'not-found' || reason === 'name-not-allowed') return fail(reason);
      // 실패했지만 실제로는 옮겨졌을 수 있다
      const to = await landed(dir, current, target).catch(() => null);
      if (to) return { ok: true, from: current, to, method: 'move', counter: target !== desired };
      // 다른 프로그램이 연 파일이면 복사해도 원본을 지우지 못하고, 그 사이 백신 검사 등으로 복사본 정리도 실패해 사본이 남을 수 있다
      if (reason === 'busy') return fail('busy');
    }
  }
  return copyThenRemove(dir, file, current, desired, limits);
}

/** 복사 → 크기·SHA-256 확인 → 원본 제거. 어디서든 실패하면 만든 복사본을 지우고 원본은 그대로 둔다 */
async function copyThenRemove(
  dir: DirLike,
  file: FileLike,
  current: string,
  desired: string,
  limits: NameLimits,
): Promise<RenameResult> {
  let created: string | null = null;
  const cleanup = async () => {
    if (created) await dir.removeEntry(created).catch(() => undefined);
  };
  try {
    // 복사하기 직전에 다시 읽는다(move가 실패하는 동안 생긴 이름)
    const entries = await listEntries(dir);
    if (!entries.some(([name]) => name === current)) return fail('not-found');
    const target = uniqueName(desired, takenBy(entries, current), limits);
    const source = await file.getFile();
    const dest = await dir.getFileHandle(target, { create: true });
    created = target;
    const writable = await dest.createWritable();
    try {
      await writable.write(source);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => undefined);
      throw error;
    }
    const copy = await dest.getFile();
    if (copy.size !== source.size || (await sha256(copy)) !== (await sha256(source))) {
      await cleanup();
      return fail('verify-failed');
    }
    try {
      await dir.removeEntry(current);
    } catch (error) {
      await cleanup();
      return fail(classify(error) === 'permission' ? 'permission' : 'busy');
    }
    created = null;
    const to = await landed(dir, current, target);
    return to ? { ok: true, from: current, to, method: 'copy', counter: target !== desired } : fail('error');
  } catch (error) {
    await cleanup();
    return fail(classify(error));
  }
}

export interface RenameJob {
  id: string;
  dir: DirLike;
  /** 고른 폴더에서 그 하위 폴더까지(디스크 이름) */
  dirPath: string[];
  current: string;
  desired: string;
}

export type JobOutcome = { id: string } & RenameResult;

export type RunStop = 'permission' | 'journal' | 'aborted';

export interface RunOptions {
  root: DirLike;
  journal: RenameJournal;
  runId: string;
  pickedAt: number;
  limits: NameLimits;
  signal?: AbortSignal;
  onResult?(outcome: JobOutcome): void;
  now?(): number;
}

/** 차례로 바꾼다. stopped가 있으면 그 이유로 남은 파일을 하지 않았다 */
export async function runRenames(
  jobs: readonly RenameJob[],
  options: RunOptions,
): Promise<{ outcomes: JobOutcome[]; stopped: RunStop | null }> {
  const outcomes: JobOutcome[] = [];
  const now = options.now ?? Date.now;
  const record = (outcome: JobOutcome) => {
    outcomes.push(outcome);
    options.onResult?.(outcome);
  };
  for (const job of jobs) {
    if (options.signal?.aborted) return { outcomes, stopped: 'aborted' };
    let access: PermissionState | 'error';
    try {
      access = await options.root.queryPermission({ mode: 'readwrite' });
    } catch {
      access = 'error';
    }
    if (access !== 'granted') return { outcomes, stopped: 'permission' };
    const entry = {
      runId: options.runId,
      pickedAt: options.pickedAt,
      dir: job.dirPath,
      from: job.current,
      to: job.desired,
      at: now(),
    };
    let id: number;
    try {
      id = await options.journal.begin(entry);
    } catch {
      return { outcomes, stopped: 'journal' };
    }
    const result = await renameEntry(job.dir, job.current, job.desired, options.limits);
    try {
      if (result.ok) await options.journal.finish(id, { ...entry, to: result.to, at: now() });
      else await options.journal.drop(id);
    } catch {
      record({ id: job.id, ...result });
      return { outcomes, stopped: 'journal' };
    }
    record({ id: job.id, ...result });
    if (!result.ok && result.reason === 'permission') return { outcomes, stopped: 'permission' };
  }
  return { outcomes, stopped: null };
}
