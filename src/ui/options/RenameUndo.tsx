// 폴더 정리 탭의 되돌리기(PLAN.md 12.4 7번, 6.8). 실행 기록에서 지금 고른 폴더의 실행을 읽어 **가장 최근 실행에만** 단추를 둔다
// (사용자 결정 2026-12-06: 최근 실행부터 차례로). 단추의 클릭 처리는 권한 요청을 맨 먼저 부른다. 되돌린 뒤 표는 낡았으므로
// 부모가 비운다(onUndone). 다른 폴더를 골랐을 때의 기록은 되돌리지 않고 지우기만 보인다.
import { useEffect, useRef, useState } from 'react';
import type { StoredFolder } from '../../core/library/folder-store';
import type { DirLike } from '../../core/library/fs-handles';
import type { RenameFailure } from '../../core/library/rename-exec';
import type { JournalRecord } from '../../core/library/rename-journal';
import type { NameLimits } from '../../core/library/rename-plan';
import {
  undoRun,
  undoRuns,
  type UndoOutcome,
  type UndoRun,
  type UndoStatus,
  type UndoStop,
} from '../../core/library/rename-undo';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { formatTime } from '../llm/usage';

export interface UndoJournal {
  records(): Promise<JournalRecord[]>;
  drop(id: number): Promise<void>;
}

const STATUS_KEYS = {
  restored: 'options.library.rename.undo.status.restored',
  nothing: 'options.library.rename.undo.status.nothing',
  both: 'options.library.rename.undo.status.both',
  missing: 'options.library.rename.undo.status.missing',
  'folder-removed': 'options.library.rename.undo.status.folderRemoved',
  'folder-kept': 'options.library.rename.undo.status.folderKept',
  unusable: 'options.library.rename.undo.status.unusable',
  failed: 'options.library.rename.undo.status.failed',
} as const satisfies Record<UndoStatus, string>;

export const FAILED_KEYS = {
  unchanged: 'options.library.rename.failed.unchanged',
  'not-found': 'options.library.rename.failed.notFound',
  'name-not-allowed': 'options.library.rename.failed.nameNotAllowed',
  'verify-failed': 'options.library.rename.failed.verifyFailed',
  busy: 'options.library.rename.failed.busy',
  permission: 'options.library.rename.failed.permission',
  error: 'options.library.rename.failed.error',
} as const satisfies Record<RenameFailure, string>;

const STOPPED_KEYS = {
  permission: 'options.library.rename.undo.stopped.permission',
  journal: 'options.library.rename.undo.stopped.journal',
  aborted: 'options.library.rename.undo.stopped.aborted',
} as const satisfies Record<UndoStop, string>;

const pathOf = (dir: readonly string[], name: string) => [...dir, name].join('/');

/** 기록 한 줄: 지금 자리 → 원래 자리(새 폴더는 그 폴더) */
function describe(outcome: UndoOutcome): string {
  const { entry } = outcome;
  if (entry.op === 'mkdir') return `${pathOf(entry.dir, entry.to)}/`;
  return `${pathOf(entry.toDir ?? entry.dir, entry.to)} → ${pathOf(entry.dir, outcome.to ?? entry.from)}`;
}

function statusText(outcome: UndoOutcome): string {
  if (outcome.status === 'failed') return t(STATUS_KEYS.failed, { reason: t(FAILED_KEYS[outcome.reason ?? 'error']) });
  if (outcome.status === 'restored' && outcome.counter) return t('options.library.rename.undo.status.counted');
  return t(STATUS_KEYS[outcome.status]);
}

export function RenameUndo({
  folder,
  journal,
  limits,
  disabled,
  version,
  onBusy,
  onUndone,
}: {
  folder: StoredFolder;
  journal: UndoJournal;
  limits(): Promise<NameLimits>;
  /** 분석·실행 중이면 누를 수 없다 */
  disabled: boolean;
  /** 바뀌면 기록을 다시 읽는다(실행 뒤) */
  version: number;
  onBusy(busy: boolean): void;
  onUndone(): void;
}) {
  const [runs, setRuns] = useState<UndoRun[]>([]);
  const [others, setOthers] = useState<JournalRecord[]>([]);
  const [running, setRunning] = useState(false);
  const [permissionPending, setPermissionPending] = useState(false);
  const undoing = useRef(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<{ outcomes: UndoOutcome[]; stopped: UndoStop | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    journal.records().then(
      (records) => {
        if (!active) return;
        setError((previous) => (previous === t('options.library.rename.undo.readFailed') ? null : previous));
        setRuns(undoRuns(records, folder.pickedAt).runs);
        setOthers(records.filter((record) => record.entry.pickedAt !== folder.pickedAt));
      },
      () => active && setError(t('options.library.rename.undo.readFailed')),
    );
    return () => {
      active = false;
    };
  }, [journal, folder.pickedAt, version, reload]);

  useEffect(() => () => abort.current?.abort(), []);

  const latest = runs[0];

  const undo = (run: UndoRun) => {
    if (undoing.current) return;
    undoing.current = true;
    // 권한 요청을 맨 먼저(사용자 동작을 잃지 않게)
    let asking: Promise<PermissionState>;
    try {
      asking = folder.handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied' as const);
    } catch {
      asking = Promise.resolve('denied');
    }
    const controller = new AbortController();
    abort.current = controller;
    setPermissionPending(true);
    onBusy(true);
    void asking
      .then(async (access) => {
        if (controller.signal.aborted) return;
        setPermissionPending(false);
        setResult(null);
        setError(null);
        if (access !== 'granted') {
          setError(t('options.library.rename.undo.noPermission'));
          onBusy(false);
          return;
        }
        setRunning(true);
        setProgress({ done: 0, total: run.records.length });
        try {
          const done = await undoRun(run, {
            root: folder.handle as DirLike,
            journal,
            limits: await limits(),
            signal: controller.signal,
            onResult: () => setProgress((prev) => ({ ...prev, done: prev.done + 1 })),
          });
          setResult(done);
        } catch {
          setError(t('options.library.rename.undo.failed'));
        } finally {
          setRunning(false);
          onBusy(false);
          // 다시 읽을 때까지 지난 목록의 단추를 보이지 않는다
          setRuns([]);
          setReload((n) => n + 1);
          onUndone();
        }
      })
      .finally(() => {
        undoing.current = false;
      });
  };

  const clearOthers = async () => {
    setError(null);
    try {
      for (const record of others) await journal.drop(record.id);
    } catch {
      setError(t('options.library.rename.undo.failed'));
    }
    setReload((n) => n + 1);
  };

  if (!latest && !others.length && !result && !error) return null;
  const counts = (outcomes: UndoOutcome[], status: UndoStatus) => outcomes.filter((o) => o.status === status).length;

  return (
    <section className="flex flex-col gap-2 rounded-md border border-border p-3" data-undo>
      <h3 className="text-sm font-semibold text-text">{t('options.library.rename.undo.title')}</h3>
      {latest ? (
        <>
          <p className="text-xs text-text-muted">{t('options.library.rename.undo.intro')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-text" data-undo-latest>
              {t('options.library.rename.undo.latest', { time: formatTime(latest.at), count: latest.records.length })}
            </span>
            <Button disabled={disabled || running || permissionPending} onClick={() => undo(latest)}>
              {t('options.library.rename.undo.button')}
            </Button>
            {running ? (
              <Button onClick={() => abort.current?.abort()}>{t('options.library.rename.cancel')}</Button>
            ) : null}
          </div>
          {runs.length > 1 ? (
            <p className="text-xs text-text-muted">
              {t('options.library.rename.undo.older', { count: runs.length - 1 })}
            </p>
          ) : null}
        </>
      ) : null}
      {running ? (
        <p role="status" className="text-sm text-text">
          <progress className="mr-2 align-middle" max={progress.total || 1} value={progress.done} />
          {t('options.library.rename.undo.progress', progress)}
        </p>
      ) : null}
      {result ? (
        <div role="status" className="flex flex-col gap-1 text-sm text-text" data-undo-result>
          <p>
            {t('options.library.rename.undo.summary', {
              restored: counts(result.outcomes, 'restored'),
              missing: counts(result.outcomes, 'missing'),
              failed:
                counts(result.outcomes, 'failed') +
                counts(result.outcomes, 'both') +
                counts(result.outcomes, 'unusable'),
            })}
          </p>
          {result.stopped ? <p className="text-danger">{t(STOPPED_KEYS[result.stopped])}</p> : null}
          <ul className="flex flex-col gap-0.5 text-xs">
            {result.outcomes.map((outcome) => (
              <li key={outcome.id} data-undo-line={outcome.status} className="break-all">
                <span className="text-text-muted">{describe(outcome)}</span> — {statusText(outcome)}
              </li>
            ))}
          </ul>
          <p className="text-xs text-text-muted">{t('options.library.rename.undo.rescan')}</p>
        </div>
      ) : null}
      {others.length ? (
        <div className="flex flex-wrap items-center gap-2" data-undo-others>
          <span className="text-xs text-text-muted">
            {t('options.library.rename.undo.others', { count: others.length })}
          </span>
          <Button disabled={disabled || running || permissionPending} onClick={() => void clearOthers()}>
            {t('options.library.rename.undo.clearOthers')}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="status" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
