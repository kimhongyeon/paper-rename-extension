import type { PdfJob } from './model-resume';
// 6.9(PLAN.md 12.5): 다운로드 후 자동 보정의 서비스 워커 배선.
// - 이름 정하기(onDeterminingFilename) 뒤: 두 쪽 모두 이름을 정하지 못했고 켜져 있으면 PDF를 저장 폴더 안 원래 이름으로 보내고
//   다운로드 ID를 session에 적는다(끝날 때까지 워커가 다시 떠도 남는다).
// - downloads.onChanged의 complete: 적어 둔 다운로드면 크롬의 최종 경로·크기를 읽어 차례로(동시에 하나) 고치고 결과를 local에 적는다.
//   중단(interrupted)이면 지운다. 줄이 비면 offscreen의 PDF를 놓는다.
import {
  appendAutoFixLog,
  AUTO_FIX_LOG_KEY,
  AUTO_FIX_PENDING_KEY,
  AUTO_FIX_PENDING_TTL_MS,
  AUTO_FIX_STORAGE_KEY,
  autoFixDownload,
  autoFixReadiness,
  parseAutoFixLog,
  parseAutoFixSettings,
  routedFilename,
  type AutoFixDeps,
  type DownloadLike,
} from '../library/auto-fix';
import type { StoredFolder } from '../library/folder-store';
import type { OffscreenReadResponse } from '../library/offscreen-pdf';
import type { PdfReadResult } from '../pdf/reader';
import { resolveBib, type ResolveDeps, type ResolveOutcome } from '../pdf/resolve-bib';
import type { PageImage } from '../pdf/resolve-bib';
import { validSuggestion, type FilenameSuggestion } from '../download/suggestion';

type Items = Record<string, unknown>;
interface Area {
  get(key: string): Promise<Items>;
  set(items: Items): Promise<void>;
}

export interface DownloadDelta {
  id: number;
  state?: { current?: string };
}

export interface AutoFixBackgroundDeps {
  local: Area;
  session: Area;
  searchDownload(id: number): Promise<{ filename?: string; fileSize?: number; state?: string } | undefined>;
  loadFolder(): Promise<StoredFolder | null>;
  /** 일반 탭 설정 중 저장 폴더·Crossref */
  settings(): Promise<{ downloadFolder: string; useCrossref: boolean }>;
  naming: AutoFixDeps['naming'];
  journal: AutoFixDeps['journal'];
  keepRuns: number;
  pdf: {
    read(name: string): Promise<OffscreenReadResponse>;
    render(name: string): Promise<PageImage | null>;
    release(): Promise<void>;
  };
  canReadImage(): Promise<boolean>;
  offerDownload?: (job: PdfJob) => void;
  resumeTask?: ResolveDeps['runTask'];
  runTask: ResolveDeps['runTask'];
  crossref: ResolveDeps['crossref'];
  now?(): number;
}

type Pending = Record<string, number>;

export function createAutoFixBackground(deps: AutoFixBackgroundDeps) {
  const now = deps.now ?? Date.now;
  let queue: Promise<void> = Promise.resolve();
  let running = 0;

  async function readiness(folder: StoredFolder) {
    const settings = parseAutoFixSettings((await deps.local.get(AUTO_FIX_STORAGE_KEY))[AUTO_FIX_STORAGE_KEY]);
    if (!settings.enabled) return 'disabled' as const;
    return autoFixReadiness((await deps.settings()).downloadFolder, folder);
  }

  let writing = Promise.resolve();
  function changePending(id: number, add: boolean) {
    const op = writing.then(async () => {
      const list = await pending();
      if (add) list[String(id)] = now();
      else if (String(id) in list) delete list[String(id)];
      else return false;
      await deps.session.set({ [AUTO_FIX_PENDING_KEY]: list });
      return true;
    });
    writing = op.then(
      () => {},
      () => {},
    );
    return op;
  }

  async function pending(): Promise<Pending> {
    const raw = (await deps.session.get(AUTO_FIX_PENDING_KEY))[AUTO_FIX_PENDING_KEY];
    const list: Pending = raw && typeof raw === 'object' ? { ...(raw as Pending) } : {};
    // 오래 끝나지 않은 다운로드는 잊는다
    for (const [id, at] of Object.entries(list))
      if (typeof at !== 'number' || now() - at > AUTO_FIX_PENDING_TTL_MS) delete list[id];
    return list;
  }

  async function resolve(
    job: Omit<PdfJob, 'scan'>,
    retry: boolean,
    name: string,
    signal?: AbortSignal,
  ): Promise<ResolveOutcome> {
    // 파일을 못 찾았거나 권한이 없으면 resolveBib가 읽기 실패(read-failed, 그 이유)로 돌려준다
    const read = (await deps.pdf.read(name)) as PdfReadResult;
    const { useCrossref } = await deps.settings();
    const outcome = await resolveBib(
      read,
      {
        // 백그라운드는 물을 수 없다: 일반 탭에서 켰을 때만
        crossrefConsent: useCrossref ? 'granted' : 'denied',
        crossref: deps.crossref,
        runTask: retry ? deps.resumeTask! : deps.runTask,
        allowOcr: read.ok && read.textStatus !== 'text' && (await deps.canReadImage().catch(() => false)),
        renderFirstPage: () => deps.pdf.render(name),
      },
      signal,
    );
    if (!retry && !signal?.aborted && read.ok) {
      const scan = read.textStatus !== 'text';
      if (
        (outcome.status === 'unresolved' &&
          (outcome.detail === 'needs-download' || outcome.detail === 'downloading')) ||
        (scan && outcome.status === 'needs-external-model' && ['no-vision', 'not-configured'].includes(outcome.reason))
      )
        deps.offerDownload?.({ ...job, scan });
    }
    return outcome;
  }

  async function run(id: number, retry?: PdfJob) {
    const item = await deps.searchDownload(id).catch(() => undefined);
    if (!item?.filename || typeof item.fileSize !== 'number' || item.fileSize < 0) return;
    if (
      retry &&
      (!deps.resumeTask ||
        item.state !== 'complete' ||
        item.filename !== retry.filename ||
        item.fileSize !== retry.fileSize)
    )
      return;
    const download = { id, filename: item.filename, fileSize: item.fileSize };
    const entry = await autoFixDownload(
      { ...download, expected: retry },
      {
        loadFolder: deps.loadFolder,
        readiness,
        resolve: (name, signal, snapshot) => resolve({ kind: 'pdf', ...download, ...snapshot }, !!retry, name, signal),
        naming: deps.naming,
        journal: deps.journal,
        keepRuns: deps.keepRuns,
        now,
      },
    );
    const log = parseAutoFixLog((await deps.local.get(AUTO_FIX_LOG_KEY))[AUTO_FIX_LOG_KEY]);
    await deps.local.set({ [AUTO_FIX_LOG_KEY]: appendAutoFixLog(log, entry) });
  }

  function enqueue(id: number, retry?: PdfJob) {
    running++;
    const job = queue.then(() => run(id, retry)).catch(() => undefined);
    queue = job.then(async () => {
      running--;
      if (running === 0) await deps.pdf.release().catch(() => undefined);
    });
    return queue;
  }
  return {
    resume: (job: PdfJob) => enqueue(job.id, job),
    /** 이름 정하기 뒤에 부른다. 정한 이름이 있으면 그대로, 없으면 맡을지 본다 */
    async route(
      item: DownloadLike,
      suggestion: FilenameSuggestion | undefined,
    ): Promise<FilenameSuggestion | undefined> {
      if (suggestion || typeof item.id !== 'number') return suggestion;
      try {
        const folder = await deps.loadFolder();
        if (!folder || (await readiness(folder)) !== 'ready') return undefined;
        const filename = routedFilename((await deps.settings()).downloadFolder, item);
        const routed = filename ? validSuggestion({ filename, conflictAction: 'uniquify' }) : null;
        if (!routed) return undefined;
        await changePending(item.id, true);
        return routed;
      } catch {
        // 맡지 못하면 지금처럼(원래 이름, 기본 위치)
        return undefined;
      }
    },
    /** downloads.onChanged. 끝나면 그 다운로드를 줄에 넣는다. 다 끝난 뒤를 기다릴 수 있게 Promise를 돌려준다 */
    onChanged(delta: DownloadDelta): Promise<void> {
      const state = delta.state?.current;
      if (state !== 'complete' && state !== 'interrupted') return Promise.resolve();
      return (async () => {
        if (!(await changePending(delta.id, false)) || state !== 'complete') return;
        await enqueue(delta.id);
      })().catch(() => undefined);
    },
  };
}

export type AutoFixBackground = ReturnType<typeof createAutoFixBackground>;
