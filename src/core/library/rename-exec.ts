// 폴더 정리의 이름 바꾸기 실행(PLAN.md 12.1 결과·12.4 안전장치, 6.5).
// - 덮어쓰지 않는다: 바꾸기 직전에 폴더를 다시 읽어 NFC + 대소문자 무시로 같은 이름이 있으면 ` (2)`…(move()·create:true는
//   같은 이름을 경고 없이 덮어쓴다). 그 사이 다른 프로그램이 같은 이름을 만들 틈은 남는다(기록).
// - 기본은 move(). 없거나 실패하면(권한·없음·막힌 이름·사용 중 말고) 복사 → 크기·SHA-256 확인 → 원본 제거. 확인에 실패하거나 원본을 지우지 못하면 복사본을
//   지우고 원본은 그대로 둔다(삭제하지 않는다).
// - 새 이름은 폴더를 다시 읽어 디스크 이름으로 돌려준다(handle.name은 넘긴 문자열 그대로라 쓰지 않는다).
// - 다른 폴더로 옮기기(6.6): 같은 규칙을 옮길 폴더 쪽에 쓴다(그 폴더를 다시 읽어 겹치면 ` (2)`, move(폴더, 이름), 안 되면 그 폴더에 복사 →
//   확인 → 원본 제거). 옮길 폴더를 새로 만들 때는 기록(op: mkdir)을 먼저 적는다. 폴더는 지우지 않는다.
// - 묶음: 파일마다 권한을 보고, 바꾸기 전에 기록(pending)을 적는다. 권한을 잃거나 기록을 못 적으면 멈춘다. 파일 하나의 실패
//   (다른 프로그램이 연 파일 등)는 그 줄에 적고 다음 파일로 간다(M65 ④).
import { errorName, listEntries, type DirLike, type FileLike } from './fs-handles';
import { nameKey, uniqueName, type NameLimits } from './rename-plan';
import type { RenameJournal } from './rename-journal';

export type RenameFailure =
  'unchanged' | 'not-found' | 'name-not-allowed' | 'verify-failed' | 'busy' | 'permission' | 'error';

export type RenameResult =
  | {
      ok: true;
      from: string;
      to: string;
      method: 'move' | 'copy';
      counter: boolean;
      /** 다른 폴더로 옮겼으면 그 폴더(고른 폴더에서, 디스크 이름) */
      toDirPath?: string[];
    }
  | { ok: false; reason: RenameFailure };

async function sha256(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

// 대용량 발굴조사보고서는 한꺼번에 메모리에 올리지 않고 같은 위치의 블록마다 검증한다.
async function sameContents(source: Blob, copy: Blob) {
  if (copy.size !== source.size) return false;
  const chunk = 4 * 1024 * 1024;
  for (let pos = 0; pos < source.size; pos += chunk) {
    if ((await sha256(copy.slice(pos, pos + chunk))) !== (await sha256(source.slice(pos, pos + chunk)))) return false;
  }
  return true;
}

export function classify(error: unknown): RenameFailure {
  const name = errorName(error);
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'permission';
  if (name === 'NotFoundError') return 'not-found';
  if (error instanceof TypeError) return 'name-not-allowed';
  if (name === 'NoModificationAllowedError' || name === 'InvalidStateError' || name === 'InvalidModificationError')
    return 'busy';
  return 'error';
}

/** 옮길 곳의 항목 열쇠(파일·폴더 모두). 같은 폴더면 지금 이름은 뺀다(자기 자리) */
function takenBy(entries: [string, unknown][], current: string | null): Set<string> {
  return new Set(entries.filter(([name]) => name !== current).map(([name]) => nameKey(name)));
}

/** 바뀌었는지 폴더를 다시 읽어 본다. 새 이름(디스크)을 돌려주고, 원래 이름이 남았거나 새 이름이 없으면 null */
async function landed(src: DirLike, dest: DirLike, current: string, target: string): Promise<string | null> {
  if ((await listEntries(src)).some(([name]) => name === current)) return null;
  const found = (await listEntries(dest)).find(([name]) => nameKey(name) === nameKey(target));
  return found ? found[0] : null;
}

/** 옮길 곳: 없으면 같은 폴더 안 이름 바꾸기 */
export interface Destination {
  dir: DirLike;
  dirPath: string[];
  verifyCopy?: boolean;
}

const fail = (reason: RenameFailure): RenameResult => ({ ok: false, reason });

/** 파일 하나의 이름을 바꾼다. to가 있으면 그 폴더로 옮긴다(to는 다른 폴더여야 한다: 같은 폴더면 넘기지 않는다) */
export async function renameEntry(
  dir: DirLike,
  current: string,
  desired: string,
  limits: NameLimits,
  to?: Destination,
): Promise<RenameResult> {
  if (!to && nameKey(desired) === nameKey(current)) return fail('unchanged');
  const dest = to?.dir ?? dir;
  const self = to ? null : current;
  const success = (name: string, target: string, method: 'move' | 'copy'): RenameResult => ({
    ok: true,
    from: current,
    to: name,
    method,
    counter: target !== desired,
    ...(to ? { toDirPath: to.dirPath } : {}),
  });
  let entries: [string, DirLike | FileLike][];
  let destEntries: [string, DirLike | FileLike][];
  try {
    entries = await listEntries(dir);
    destEntries = to ? await listEntries(dest) : entries;
  } catch (error) {
    return fail(classify(error));
  }
  const source = entries.find(([name, handle]) => name === current && handle.kind === 'file');
  if (!source) return fail('not-found');
  const file = source[1] as FileLike;
  if (!to?.verifyCopy && typeof file.move === 'function') {
    const target = uniqueName(desired, takenBy(destEntries, self), limits);
    if (!to && nameKey(target) === nameKey(current)) return fail('unchanged');
    try {
      // Chrome은 사용자 동작이 없는 자동 보정에서 move(이름)을 거절한다.
      // 같은 폴더 안에서도 쓰기 권한을 받은 목적지 핸들을 명시한다.
      await file.move(dest, target);
      const name = await landed(dir, dest, current, target);
      return name ? success(name, target, 'move') : fail('error');
    } catch (error) {
      const reason = classify(error);
      if (reason === 'permission' || reason === 'not-found' || reason === 'name-not-allowed') return fail(reason);
      // 실패했지만 실제로는 옮겨졌을 수 있다
      const name = await landed(dir, dest, current, target).catch(() => null);
      if (name) return success(name, target, 'move');
      // 다른 프로그램이 연 파일이면 복사해도 원본을 지우지 못하고, 그 사이 백신 검사 등으로 복사본 정리도 실패해 사본이 남을 수 있다
      if (reason === 'busy') return fail('busy');
    }
  }
  return copyThenRemove(dir, dest, self, file, current, desired, limits, success);
}

/** 복사 → 크기·SHA-256 확인 → 원본 제거. 어디서든 실패하면 만든 복사본을 지우고 원본은 그대로 둔다 */
async function copyThenRemove(
  dir: DirLike,
  dest: DirLike,
  self: string | null,
  file: FileLike,
  current: string,
  desired: string,
  limits: NameLimits,
  success: (name: string, target: string, method: 'copy') => RenameResult,
): Promise<RenameResult> {
  let created: string | null = null;
  const cleanup = async () => {
    if (created) await dest.removeEntry(created).catch(() => undefined);
  };
  try {
    // 복사하기 직전에 다시 읽는다(move가 실패하는 동안 생긴 이름)
    if (!(await listEntries(dir)).some(([name]) => name === current)) return fail('not-found');
    const target = uniqueName(desired, takenBy(await listEntries(dest), self), limits);
    // 번호를 붙인 결과가 원본이면 복사본 정리나 원본 제거가 같은 파일을 지운다.
    if (self !== null && nameKey(target) === nameKey(self)) return fail('unchanged');
    const source = await file.getFile();
    const copyHandle = await dest.getFileHandle(target, { create: true });
    created = target;
    const writable = await copyHandle.createWritable();
    try {
      await writable.write(source);
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => undefined);
      throw error;
    }
    const copy = await copyHandle.getFile();
    if (!(await sameContents(source, copy))) {
      await cleanup();
      return fail('verify-failed');
    }
    // removeEntry는 파일 핸들이 아닌 경로를 지운다. 복사 중 교체·수정된 원본은 보존한다.
    const latest = await (await dir.getFileHandle(current)).getFile();
    if (latest.size !== source.size || latest.lastModified !== source.lastModified) {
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
    const name = await landed(dir, dest, current, target);
    return name ? success(name, target, 'copy') : fail('error');
  } catch (error) {
    await cleanup();
    return fail(classify(error));
  }
}

/** 폴더를 찾거나 만든다. 이미 있으면(대소문자 무시) 그것을 쓰고 created: false. 같은 이름의 파일이 있으면 던진다 */
export async function ensureFolder(
  parent: DirLike,
  name: string,
): Promise<{ dir: DirLike; name: string; created: boolean }> {
  const existing = (await listEntries(parent)).find(([entry]) => nameKey(entry) === nameKey(name));
  if (existing) {
    if (existing[1].kind !== 'directory')
      throw Object.assign(new Error('file in the way'), { name: 'TypeMismatchError' });
    return { dir: existing[1], name: existing[0], created: false };
  }
  const dir = await parent.getDirectoryHandle(name, { create: true });
  const found = (await listEntries(parent)).find(([entry]) => nameKey(entry) === nameKey(name));
  return { dir, name: found?.[0] ?? name, created: true };
}

export interface RenameJob {
  id: string;
  dir: DirLike;
  /** 고른 폴더에서 그 하위 폴더까지(디스크 이름) */
  dirPath: string[];
  current: string;
  desired: string;
  /** 옮길 폴더(6.6). 없으면 같은 폴더 안에서 이름만 바꾼다 */
  to?: Destination;
  /** 옮길 폴더를 새로 만든다(to 대신). 이미 있으면(다른 파일이 먼저 만들었거나 그 사이 생겼으면) 그것을 쓴다 */
  createIn?: { parent: DirLike; parentPath: string[]; name: string };
}

export type JobOutcome = { id: string } & RenameResult;

export type RunStop = 'permission' | 'journal' | 'aborted';

/** 폴더를 만들지 못했을 때(같은 이름의 파일 등) 그 줄의 이유 */
const folderFailure = (error: unknown): RenameFailure => {
  const reason = classify(error);
  return reason === 'permission' ? 'permission' : 'error';
};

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
    let to = job.to;
    if (job.createIn) {
      const { parent, parentPath, name } = job.createIn;
      const made = await makeFolder(parent, parentPath, name, options, now);
      if (made === 'journal') return { outcomes, stopped: 'journal' };
      if (!('dir' in made)) {
        record({ id: job.id, ok: false, reason: made.reason });
        if (made.reason === 'permission') return { outcomes, stopped: 'permission' };
        continue;
      }
      to = { dir: made.dir, dirPath: [...parentPath, made.name] };
    }
    // 같은 폴더에서 대소문자만 다르면 바꾸지 않으므로(unchanged) 번호를 정하지 않는다
    const target =
      !to && nameKey(job.desired) === nameKey(job.current)
        ? job.desired
        : await intendedName(job.dir, job.current, job.desired, options.limits, to);
    const entry = {
      runId: options.runId,
      pickedAt: options.pickedAt,
      dir: job.dirPath,
      ...(to ? { toDir: to.dirPath } : {}),
      from: job.current,
      to: target,
      at: now(),
    };
    let id: number;
    try {
      id = await options.journal.begin(entry);
    } catch {
      return { outcomes, stopped: 'journal' };
    }
    const tried = await renameEntry(job.dir, job.current, target, options.limits, to);
    // 번호는 바라는 이름과 견준다(target에 이미 붙었을 수 있다)
    const result: RenameResult = tried.ok ? { ...tried, counter: tried.to !== job.desired } : tried;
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

/** 기록할 이름: 옮길 곳을 다시 읽어 번호까지 정한다(기록의 pending이 다른 파일의 이름을 가리키지 않게). 못 읽으면 바라는 이름 */
export async function intendedName(
  dir: DirLike,
  current: string,
  desired: string,
  limits: NameLimits,
  to?: Destination,
) {
  try {
    return uniqueName(desired, takenBy(await listEntries(to?.dir ?? dir), to ? null : current), limits);
  } catch {
    return desired;
  }
}

/** 옮길 폴더를 찾거나 만든다. 새로 만들 때만 기록(op: mkdir)을 먼저 적는다 */
async function makeFolder(
  parent: DirLike,
  parentPath: string[],
  name: string,
  options: RunOptions,
  now: () => number,
): Promise<{ dir: DirLike; name: string } | { reason: RenameFailure } | 'journal'> {
  let existing: [string, DirLike | FileLike] | undefined;
  try {
    existing = (await listEntries(parent)).find(([entry]) => nameKey(entry) === nameKey(name));
  } catch (error) {
    return { reason: folderFailure(error) };
  }
  if (existing) return existing[1].kind === 'directory' ? { dir: existing[1], name: existing[0] } : { reason: 'error' };
  const entry = {
    runId: options.runId,
    pickedAt: options.pickedAt,
    dir: parentPath,
    op: 'mkdir' as const,
    from: name,
    to: name,
    at: now(),
  };
  let id: number;
  try {
    id = await options.journal.begin(entry);
  } catch {
    return 'journal';
  }
  let made: { dir: DirLike; name: string };
  try {
    made = await ensureFolder(parent, name);
  } catch (error) {
    await options.journal.drop(id).catch(() => undefined);
    return { reason: folderFailure(error) };
  }
  try {
    await options.journal.finish(id, { ...entry, to: made.name, at: now() });
  } catch {
    return 'journal';
  }
  return made;
}
