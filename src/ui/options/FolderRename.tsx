// 폴더 정리 탭의 이름 바꾸기(PLAN.md 12.4 2·3·5·6번, 6.5): 찾기 → 분석(진행·취소) → 미리보기(줄마다 고치기·빼기) → 실행 → 결과.
// - 분석 중 전송이 일어나므로(Crossref에 DOI, 모델에 PDF 글·첫 쪽 그림) 알림은 분석 단추 앞에 둔다(12.4 안전장치).
// - Crossref 허락·키 보관소 잠금·외부 모델 필요는 파일마다 묻지 않고 분석이 끝난 뒤 한 번씩 묻고, 해당 파일만 다시 분석한다.
// - 실행 단추의 클릭 처리는 권한 요청을 맨 먼저 부른다(이미 허용이면 창 없이 granted).
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeFiles, proposeName, type NamingConfig } from '../../core/library/analyze';
import type { DirLike } from '../../core/library/fs-handles';
import type { StoredFolder } from '../../core/library/folder-store';
import {
  runRenames,
  type JobOutcome,
  type RenameFailure,
  type RenameJob,
  type RunStop,
} from '../../core/library/rename-exec';
import { nameKey, normalizeNewName, planNames, type PlannedName } from '../../core/library/rename-plan';
import { dirKeyOf, scanFolder, type ScannedPdf, type ScanResult } from '../../core/library/scan';
import type { CrossrefConsent, ResolveOutcome, UnresolvedReason } from '../../core/pdf/resolve-bib';
import type { VaultProvider } from '../../core/vault/vault';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { createBrowserRenameApi, type RenameApi, type RenameSession } from './rename-api';

interface Row {
  file: ScannedPdf;
  outcome: ResolveOutcome | null;
  /** 서지로 지은 이름 */
  proposed: string | null;
  /** 사용자가 고친 이름(없으면 proposed) */
  edit: string | null;
  include: boolean;
  result?: JobOutcome;
}

type Phase = 'idle' | 'analyzing' | 'ready' | 'renaming' | 'done';

/** 화면이 열려 있는 동안 같은 파일을 다시 분석하지 않는다(12.4 3번) */
const CACHE = new Map<string, ResolveOutcome>();
let defaultApi: RenameApi | null = null;

const UNRESOLVED_KEYS = {
  'read-failed': 'options.library.rename.unresolved.readFailed',
  'render-failed': 'options.library.rename.unresolved.renderFailed',
  'llm-failed': 'options.library.rename.unresolved.llmFailed',
  'no-result': 'options.library.rename.unresolved.noResult',
  aborted: 'options.library.rename.unresolved.aborted',
} as const satisfies Record<UnresolvedReason, string>;

const FAILED_KEYS = {
  unchanged: 'options.library.rename.failed.unchanged',
  'not-found': 'options.library.rename.failed.notFound',
  'name-not-allowed': 'options.library.rename.failed.nameNotAllowed',
  'verify-failed': 'options.library.rename.failed.verifyFailed',
  busy: 'options.library.rename.failed.busy',
  permission: 'options.library.rename.failed.permission',
  error: 'options.library.rename.failed.error',
} as const satisfies Record<RenameFailure, string>;

const STOPPED_KEYS = {
  permission: 'options.library.rename.stopped.permission',
  journal: 'options.library.rename.stopped.journal',
  aborted: 'options.library.rename.stopped.aborted',
} as const satisfies Record<RunStop, string>;

const PROVIDER_KEYS = {
  openai: 'options.library.rename.provider.openai',
  anthropic: 'options.library.rename.provider.anthropic',
  google: 'options.library.rename.provider.google',
  openai_compatible: 'options.library.rename.provider.compatible',
} as const satisfies Record<VaultProvider, string>;

function sourceText(outcome: ResolveOutcome): string {
  switch (outcome.status) {
    case 'resolved':
      return t(
        outcome.via === 'doi'
          ? 'options.library.rename.viaDoi'
          : outcome.via === 'text'
            ? 'options.library.rename.viaText'
            : 'options.library.rename.viaOcr',
      );
    case 'needs-crossref-consent':
      return t('options.library.rename.needsConsent');
    case 'needs-external-model':
      return t('options.library.rename.needsExternal');
    case 'locked':
      return t('options.library.rename.locked');
    default:
      return t(UNRESOLVED_KEYS[outcome.reason]);
  }
}

function withOutcome(row: Row, outcome: ResolveOutcome, naming: NamingConfig): Row {
  const proposed = outcome.status === 'resolved' ? proposeName(outcome.fields, row.file.name, naming) : null;
  return {
    ...row,
    outcome,
    proposed,
    edit: null,
    include: proposed !== null && nameKey(proposed) !== nameKey(row.file.name),
  };
}

export function FolderRename({ folder, api }: { folder: StoredFolder; api?: RenameApi }) {
  const [lib] = useState(() => api ?? (defaultApi ??= createBrowserRenameApi()));
  const root = folder.handle as DirLike;
  const [phase, setPhase] = useState<Phase>('idle');
  const [rows, setRows] = useState<Row[]>([]);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [naming, setNaming] = useState<NamingConfig | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [externalName, setExternalName] = useState<VaultProvider | null>(null);
  /** 외부 모델을 연결했지만 키 보관소가 잠겼다(그러면 글 PDF는 내장 모델로 가서 "외부 모델 필요"·"AI 오류"로 끝난다) */
  const [vaultLocked, setVaultLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const consent = useRef<CrossrefConsent>('unknown');
  const session = useRef<RenameSession | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void lib.aiState().then((state) => {
      if (active) applyAi(state);
    });
    return () => {
      active = false;
      abort.current?.abort();
      session.current?.dispose();
      session.current = null;
    };
  }, [lib]);

  function applyAi(state: Awaited<ReturnType<RenameApi['aiState']>>) {
    const provider = state?.config.activeExternal ?? null;
    setExternalName(provider);
    setVaultLocked(Boolean(provider && state?.vault.exists && !state.vault.unlocked));
  }

  async function analyze(files: ScannedPdf[], config: NamingConfig) {
    const controller = new AbortController();
    abort.current = controller;
    setPhase('analyzing');
    setProgress({ done: 0, total: files.length });
    try {
      session.current ??= await lib.session();
      const current = session.current;
      const answer = consent.current;
      await analyzeFiles(files, {
        resolve: (bytes, signal) => current.resolve(answer, bytes, signal),
        cache: CACHE,
        signal: controller.signal,
        onProgress: (done, total, file, outcome) => {
          setProgress({ done, total });
          setRows((prev) => prev.map((row) => (row.file.id === file.id ? withOutcome(row, outcome, config) : row)));
        },
      });
      if (controller.signal.aborted) setMessage({ tone: 'error', text: t('options.library.rename.cancelled') });
    } catch {
      setMessage({ tone: 'error', text: t('options.library.rename.analyzeFailed') });
    }
    setPhase('ready');
  }

  async function start() {
    setMessage(null);
    setSummary(null);
    setPhase('analyzing');
    setProgress({ done: 0, total: 0 });
    // 전송 알림·잠금 안내가 지금 설정을 따르게 분석마다 다시 읽는다
    const [config, answer, ai] = await Promise.all([lib.naming(), lib.crossrefConsent(), lib.aiState()]);
    applyAi(ai);
    setNaming(config);
    consent.current = answer;
    let found: ScanResult;
    try {
      found = await scanFolder(root);
    } catch {
      setMessage({ tone: 'error', text: t('options.library.rename.scanFailed') });
      setPhase('idle');
      return;
    }
    setScan(found);
    setRows(found.files.map((file) => ({ file, outcome: null, proposed: null, edit: null, include: false })));
    if (!found.files.length) {
      setMessage({ tone: 'ok', text: t('options.library.rename.noPdf') });
      setPhase('idle');
      return;
    }
    await analyze(found.files, config);
  }

  /** 상태가 이런 파일들만 다시 분석한다 */
  const rerun = (match: (outcome: ResolveOutcome) => boolean) => {
    if (!naming) return;
    setMessage(null);
    void analyze(
      rows.filter((row) => row.outcome && match(row.outcome)).map((row) => row.file),
      naming,
    );
  };

  const answerConsent = (value: 'granted' | 'denied') => {
    consent.current = value;
    rerun((outcome) => outcome.status === 'needs-crossref-consent');
  };

  /** 잠금을 풀면 다시 볼 파일: 잠김, 그리고 외부 모델이 잠겨 있던 동안의 "외부 모델 필요"·"AI 오류" */
  const unlockable = (outcome: ResolveOutcome) =>
    outcome.status === 'locked' ||
    (vaultLocked &&
      (outcome.status === 'needs-external-model' ||
        (outcome.status === 'unresolved' && outcome.reason === 'llm-failed')));

  const unlock = async () => {
    const result = await lib.unlock(password);
    setPassword('');
    if (!result.ok) {
      setMessage({ tone: 'error', text: t('options.library.rename.unlockFailed') });
      return;
    }
    setVaultLocked(false);
    rerun(unlockable);
  };

  const plan = useMemo(() => {
    const limits = naming?.limits ?? { maxChars: 180, maxBytes: 0 };
    const items = rows.map((row) => {
      const typed = row.edit ?? row.proposed;
      return {
        id: row.file.id,
        dirKey: dirKeyOf(row.file.dirPath),
        current: row.file.name,
        desired: row.include && typed ? normalizeNewName(typed, limits) : null,
      };
    });
    return new Map(planNames(items, scan?.names ?? new Map(), limits).map((p) => [p.id, p]));
  }, [rows, naming, scan]);

  const jobs: RenameJob[] = rows.flatMap((row) => {
    const planned = plan.get(row.file.id);
    return planned?.status === 'rename' && !row.result
      ? [
          {
            id: row.file.id,
            dir: row.file.dir,
            dirPath: row.file.dirPath,
            current: row.file.name,
            desired: planned.name,
          },
        ]
      : [];
  });

  const execute = () => {
    // 권한 요청을 맨 먼저(사용자 동작을 잃지 않게). 이미 허용이면 창 없이 granted
    const asking = folder.handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied' as const);
    if (!naming) return;
    const list = jobs;
    // 미리보기에서 이미 번호를 붙인 줄(실행에서 더 붙으면 결과의 counter)
    const numbered = new Set(
      list
        .filter((job) => {
          const planned = plan.get(job.id);
          return planned?.status === 'rename' && planned.counter;
        })
        .map((job) => job.id),
    );
    void asking.then(async (access) => {
      if (access !== 'granted') {
        setMessage({ tone: 'error', text: t('options.library.rename.noPermission') });
        return;
      }
      const controller = new AbortController();
      abort.current = controller;
      setMessage(null);
      setPhase('renaming');
      setProgress({ done: 0, total: list.length });
      const result = await runRenames(list, {
        root,
        journal: lib.journal,
        runId: lib.newRunId(),
        pickedAt: folder.pickedAt,
        limits: naming.limits,
        signal: controller.signal,
        onResult: (outcome) => {
          setProgress((prev) => ({ ...prev, done: prev.done + 1 }));
          setRows((prev) => prev.map((row) => (row.file.id === outcome.id ? { ...row, result: outcome } : row)));
        },
      });
      setSummary({
        ...result,
        counted: result.outcomes.filter((o) => o.ok && (o.counter || numbered.has(o.id))).length,
      });
      setPhase('done');
    });
  };

  const setRow = (id: string, patch: Partial<Row>) =>
    setRows((prev) => prev.map((row) => (row.file.id === id ? { ...row, ...patch } : row)));

  const busy = phase === 'analyzing' || phase === 'renaming';
  const count = (status: ResolveOutcome['status']) => rows.filter((row) => row.outcome?.status === status).length;
  const consentCount = count('needs-crossref-consent');
  const lockedCount = rows.filter((row) => row.outcome && unlockable(row.outcome)).length;
  const externalCount = vaultLocked ? 0 : count('needs-external-model');
  const selectable = rows.filter((row) => !row.result && (row.edit ?? row.proposed));
  const allSelected = selectable.length > 0 && selectable.every((row) => row.include);

  return (
    <section className="flex flex-col gap-3" aria-labelledby="library-rename-title">
      <h2 id="library-rename-title" className="text-sm font-semibold text-text">
        {t('options.library.rename.title')}
      </h2>
      <p className="text-xs text-text-muted">{t('options.library.rename.intro')}</p>
      <p className="text-xs text-text-muted" data-notice="transfer">
        {externalName
          ? t('options.library.rename.noticeExternal', { provider: t(PROVIDER_KEYS[externalName]) })
          : t('options.library.rename.noticeBuiltin')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void start()}>
          {rows.length ? t('options.library.rename.again') : t('options.library.rename.start')}
        </Button>
        {busy ? <Button onClick={() => abort.current?.abort()}>{t('options.library.rename.cancel')}</Button> : null}
      </div>
      {busy ? (
        <p role="status" className="text-sm text-text">
          <progress className="mr-2 align-middle" max={progress.total || 1} value={progress.done} />
          {t(phase === 'renaming' ? 'options.library.rename.renaming' : 'options.library.rename.progress', {
            done: progress.done,
            total: progress.total,
          })}
        </p>
      ) : null}
      {scan?.truncated ? (
        <p className="text-xs text-text-muted">{t('options.library.rename.truncated', { max: scan.files.length })}</p>
      ) : null}

      {phase === 'ready' && consentCount ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-ask="crossref">
          <p className="text-sm text-text">{t('options.library.rename.askConsent', { count: consentCount })}</p>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => answerConsent('granted')}>
              {t('options.library.rename.allowCrossref')}
            </Button>
            <Button onClick={() => answerConsent('denied')}>{t('options.library.rename.denyCrossref')}</Button>
          </div>
        </div>
      ) : null}
      {phase === 'ready' && lockedCount ? (
        <form
          className="flex flex-col gap-2 rounded-md border border-border p-3"
          data-ask="locked"
          onSubmit={(event) => {
            event.preventDefault();
            void unlock();
          }}
        >
          <label className="flex flex-col gap-1 text-sm text-text">
            {t('options.library.rename.askUnlock', { count: lockedCount })}
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="rounded-md border border-border bg-surface-raised px-2 py-1.5 text-sm text-text"
            />
          </label>
          <div>
            <Button type="submit" variant="primary" disabled={!password}>
              {t('options.library.rename.unlock')}
            </Button>
          </div>
        </form>
      ) : null}
      {phase === 'ready' && externalCount ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-ask="external">
          <p className="text-sm text-text">{t('options.library.rename.askExternal', { count: externalCount })}</p>
        </div>
      ) : null}

      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-text">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="p-1">
                  <input
                    type="checkbox"
                    aria-label={t('options.library.rename.selectAll')}
                    checked={allSelected}
                    disabled={busy || phase === 'done' || !selectable.length}
                    onChange={() =>
                      setRows((prev) =>
                        prev.map((row) =>
                          !row.result && (row.edit ?? row.proposed) ? { ...row, include: !allSelected } : row,
                        ),
                      )
                    }
                  />
                </th>
                <th className="p-1">{t('options.library.rename.colCurrent')}</th>
                <th className="p-1">{t('options.library.rename.colNew')}</th>
                <th className="p-1">{t('options.library.rename.colSource')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <RowView
                  key={row.file.id}
                  row={row}
                  planned={plan.get(row.file.id)}
                  disabled={busy || phase === 'done'}
                  onToggle={(include) => setRow(row.file.id, { include })}
                  onEdit={(edit) => setRow(row.file.id, { edit, include: true })}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {phase === 'ready' || phase === 'renaming' ? (
        <div>
          <Button variant="primary" disabled={busy || !jobs.length} onClick={execute}>
            {t('options.library.rename.execute', { count: jobs.length })}
          </Button>
        </div>
      ) : null}
      {summary ? <Summary summary={summary} /> : null}
      {message ? (
        <p role="status" className={`text-sm ${message.tone === 'error' ? 'text-danger' : 'text-text'}`}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}

function RowView({
  row,
  planned,
  disabled,
  onToggle,
  onEdit,
}: {
  row: Row;
  planned: PlannedName | undefined;
  disabled: boolean;
  onToggle(include: boolean): void;
  onEdit(value: string): void;
}) {
  const outcome = row.outcome;
  const typed = row.edit ?? row.proposed ?? '';
  const path = row.file.dirPath.length ? `${row.file.dirPath.join('/')}/` : '';
  const invalid = row.include && typed !== '' && planned?.status === 'skip';
  return (
    <tr className="border-b border-border align-top" data-row={row.file.id}>
      <td className="p-1">
        <input
          type="checkbox"
          aria-label={t('options.library.rename.selectRow', { name: row.file.name })}
          checked={row.include}
          disabled={disabled || !!row.result || !typed}
          onChange={(event) => onToggle(event.target.checked)}
        />
      </td>
      <td className="p-1 break-all">
        <span className="text-text-muted">{path}</span>
        {row.file.name}
      </td>
      <td className="p-1">
        {row.result ? (
          <span data-result={row.result.ok ? 'ok' : row.result.reason}>
            {row.result.ok
              ? t('options.library.rename.done', { name: row.result.to })
              : t(FAILED_KEYS[row.result.reason])}
          </span>
        ) : (
          <>
            <input
              aria-label={t('options.library.rename.editRow', { name: row.file.name })}
              value={typed}
              disabled={disabled || !outcome}
              onChange={(event) => onEdit(event.target.value)}
              className="w-full min-w-48 rounded-md border border-border bg-surface-raised px-1 py-0.5 text-xs text-text"
            />
            {planned?.status === 'rename' && planned.name !== typed ? (
              <span className="block text-text-muted" data-planned>
                → {planned.name}
                {planned.counter ? ` ${t('options.library.rename.counter')}` : ''}
              </span>
            ) : null}
            {planned?.status === 'unchanged' || (typed && nameKey(typed) === nameKey(row.file.name)) ? (
              <span className="block text-text-muted">{t('options.library.rename.unchanged')}</span>
            ) : null}
            {invalid ? <span className="block text-danger">{t('options.library.rename.invalidName')}</span> : null}
          </>
        )}
      </td>
      <td className="p-1" data-source={outcome?.status ?? 'pending'}>
        {outcome ? sourceText(outcome) : t('options.library.rename.pending')}
        {outcome?.status === 'resolved' && !outcome.checked ? (
          <span className="ml-1 rounded bg-surface-sunken px-1 text-text-muted" data-unchecked>
            {t('options.library.rename.unchecked')}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

interface SummaryData {
  outcomes: JobOutcome[];
  stopped: RunStop | null;
  /** 같은 이름이 있어 번호를 붙인 것 */
  counted: number;
}

function Summary({ summary }: { summary: SummaryData }) {
  const done = summary.outcomes.filter((o) => o.ok);
  const counted = summary.counted;
  const failed = summary.outcomes.filter((o) => !o.ok).length;
  return (
    <div role="status" className="flex flex-col gap-1 text-sm text-text" data-summary>
      <p>{t('options.library.rename.summary', { done: done.length, counted, failed })}</p>
      {summary.stopped ? <p className="text-danger">{t(STOPPED_KEYS[summary.stopped])}</p> : null}
    </div>
  );
}
