import type { Area } from '../vault/vault';
import type { LanguageModelAvailability } from '../llm/providers/chrome-builtin';

export const RESUME_ALARM = 'builtinModelResume';
export const RESUME_SIGNAL = 'builtinResumeSignal';
export type PdfJob = {
  kind: 'pdf';
  id: number;
  filename: string;
  fileSize: number;
  pickedAt: number;
  lastModified: number;
  scan: boolean;
};
export type PageJob = { kind: 'page' | 'estimate' | 'learn' | 'rule'; tabId: number; url: string; key: string };
export type ManualRequest = { kind: 'estimate' | 'learn'; tabId: number; url: string; target?: unknown };
export type ResumeJob = PdfJob | PageJob;
type Entry = { job: ResumeJob; at: number };
const KEY = 'builtinResumeJobs';
const TTL = 24 * 3600_000;
function identity(job: ResumeJob) {
  return job.kind === 'pdf'
    ? 'pdf:' + job.id
    : JSON.stringify([job.kind === 'learn' || job.kind === 'rule', job.tabId, job.url]);
}

// 세션에는 원문 대신 다시 찾을 단서만 둔다. 모델 실행 중에도 새 작업을 받을 수 있게 목록 변경만 직렬화한다.
export function createModelResume(deps: {
  session: Pick<Area, 'get' | 'set'>;
  watch(active: boolean): Promise<void>;
  availability(scan: boolean): Promise<LanguageModelAvailability>;
  run(job: ResumeJob): Promise<void>;
}) {
  let tail = Promise.resolve();
  function update<T>(edit: (entries: Entry[]) => T, start = false) {
    const op = tail.then(async () => {
      const stored = (await deps.session.get(KEY))[KEY] as Entry[] | undefined;
      const entries = (stored ?? []).filter((e) => Date.now() - e.at < TTL);
      const result = edit(entries);
      await deps.session.set({ [KEY]: entries });
      if (!entries.length || start) await deps.watch(entries.length > 0);
      return result;
    });
    tail = op.then(
      () => {},
      () => {},
    );
    return op;
  }
  let draining = false;
  async function check() {
    if (draining) return;
    draining = true;
    try {
      const states = new Map<boolean, LanguageModelAvailability>();
      while (true) {
        const entries = await update((list) => list.slice());
        if (!entries.length) return;
        let ready: Entry | undefined;
        for (const entry of entries) {
          const scan = entry.job.kind === 'pdf' && entry.job.scan;
          if (!states.has(scan)) states.set(scan, await deps.availability(scan));
          if (states.get(scan) === 'available') {
            ready = entry;
            break;
          }
        }
        if (!ready) return;
        // 실행 중 워커가 종료되면 다음 알람에서 복구한다. 완료된 추정·변경된 파일은 실행 전에 다시 확인한다.
        const next = ready;
        const indexOf = (e: Entry) => e.at === next.at && identity(e.job) === identity(next.job);
        if (!(await update((list) => list.some(indexOf)))) continue;
        await deps.run(next.job).catch(() => undefined);
        await update((list) => {
          const i = list.findIndex(indexOf);
          if (i >= 0) list.splice(i, 1);
        });
      }
    } finally {
      draining = false;
    }
  }
  return {
    check,
    async start() {
      await update(() => {}, true);
      await check();
    },
    cancel: () =>
      update((list) => {
        list.length = 0;
      }),
    async add(job: ResumeJob, started = true) {
      await update((list) => {
        const index = list.findIndex((e) => identity(job) === identity(e.job));
        if (index >= 0) {
          if (job.kind !== 'estimate' && job.kind !== 'learn') return;
          list.splice(index, 1);
        }
        list.push({ job, at: Date.now() });
      }, started);
      if (started) await check();
    },
  };
}
