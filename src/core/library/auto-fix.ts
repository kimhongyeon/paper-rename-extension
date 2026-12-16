// 다운로드 후 자동 보정(PLAN.md 12.5, 6.9, 선택 기능, 기본 꺼짐). 이름을 정하지 못한 PDF 다운로드를 끝난 뒤 고른 폴더에서 찾아
// 서지 결정 사슬(12.3)로 이름을 바꾼다. 서비스 워커가 부르고, 읽기·모델·폴더는 넘겨받는다(여기는 시험할 수 있게 순수에 가깝다).
// 사용자 결정(2026-12-06):
// - D17: 일반 탭의 "저장 폴더"의 마지막 이름이 고른 폴더 이름과 같을 때만 켜진다. 켜지면 서지를 못 찾은 PDF도 원래 이름 그대로
//   그 저장 폴더에 넣는다(아니면 다운로드 폴더 바로 아래로 가서 고른 폴더에 닿지 않는다). 확장은 고른 폴더의 전체 경로를 모르므로,
//   끝난 뒤 고른 폴더(맨 위)에서 **이름과 크기가 맞는 파일**만 고친다. 없으면 건드리지 않고 "폴더 밖에 저장됨"으로 적는다.
// - 대상: 등록·허용 사이트에서 받은 PDF만.
// - 권한이 granted가 아니면 건너뛰고 적는다(팝업 맨 위 알림이 이것을 보인다, D18).
// 내가 정한 것: 그 자리에서 이름만 바꾼다(연도·주제 폴더로 옮기지 않는다). Crossref는 일반 탭의 Crossref 설정이 켜졌을 때만,
// 외부 모델은 AI 탭의 자동 보강(autoEnrichExternal)을 따른다(사용 한도도 걸린다). 바꾼 것은 실행 기록에 남겨 6.8 되돌리기로 돌릴 수 있다.
import { isAcademicSite, isRegisteredSiteUrl, isReportSite } from '../sites/site-policy';
import type { ResolveOutcome } from '../pdf/resolve-bib';
import type { NamingConfig } from './analyze';
import { proposeName } from './analyze';
import type { StoredFolder } from './folder-store';
import { listEntries, type DirLike, type FileLike } from './fs-handles';
import { intendedName, renameEntry } from './rename-exec';
import type { RenameJournal } from './rename-journal';
import { nameKey } from './rename-plan';

/** local: { enabled } (폴더 핸들이 기기마다라 sync가 아니다) */
export const AUTO_FIX_STORAGE_KEY = 'libraryAutoFix';
/** local: 최근 결과(화면·팝업이 읽는다) */
export const AUTO_FIX_LOG_KEY = 'libraryAutoFixLog';
/** session: 다운로드 ID → 맡은 시각(이름을 정할 때 적고 끝나면 지운다. 그 사이 워커가 다시 떠도 남는다) */
export const AUTO_FIX_PENDING_KEY = 'libraryAutoFixPending';
export const AUTO_FIX_LOG_MAX = 30;
/** 맡은 지 이만큼 지나도 끝나지 않은 다운로드는 잊는다(큰 파일·멈춘 다운로드) */
export const AUTO_FIX_PENDING_TTL_MS = 6 * 60 * 60 * 1000;

export interface AutoFixSettings {
  enabled: boolean;
}

export function parseAutoFixSettings(value: unknown): AutoFixSettings {
  return { enabled: Boolean(value && typeof value === 'object' && (value as AutoFixSettings).enabled === true) };
}

/** 켤 수 있는지(그리고 켜져 있으면 움직이는지)의 이유 */
export type AutoFixReadiness = 'ready' | 'no-folder' | 'no-download-folder' | 'year-folder' | 'mismatch';

/** 저장 폴더(다운로드 안 하위 경로)의 마지막 이름이 고른 폴더 이름과 같은가. {year}가 들어가면 파일마다 달라 쓸 수 없다 */
export function autoFixReadiness(downloadFolder: string, folder: Pick<StoredFolder, 'name'> | null): AutoFixReadiness {
  if (!folder) return 'no-folder';
  const segments = downloadFolder
    .trim()
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (!segments.length) return 'no-download-folder';
  if (/\{\s*year\s*\}/i.test(downloadFolder)) return 'year-folder';
  return nameKey(segments[segments.length - 1] as string) === nameKey(folder.name) ? 'ready' : 'mismatch';
}

export interface DownloadLike {
  id?: number;
  url?: string;
  finalUrl?: string;
  referrer?: string;
  filename?: string;
  mime?: string;
}

/** 경로의 마지막 조각(윈도우·맥 구분자 모두) */
export const baseName = (path: string) => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

export function isPdfDownload(item: DownloadLike): boolean {
  if (String(item.mime || '').toLowerCase() === 'application/pdf') return true;
  if (/\.pdf$/i.test(baseName(String(item.filename || '')))) return true;
  return [item.finalUrl, item.url].some((value) => {
    try {
      return /\.pdf$/i.test(new URL(String(value)).pathname);
    } catch {
      return false;
    }
  });
}

/** 등록 사이트·허용한 사이트(프록시 포함)에서 받은 것인가 */
export function fromKnownSite(item: DownloadLike): boolean {
  return [item.url, item.finalUrl, item.referrer].some(
    (value) => Boolean(value) && (isRegisteredSiteUrl(value) || isAcademicSite(value) || isReportSite(value)),
  );
}

/**
 * 이름을 정하지 못한 다운로드를 맡을지: 맡으면 저장 폴더 안의 원래 이름(크롬이 정한 이름 그대로)을 돌려준다.
 * downloadFolder는 이미 ready로 확인한 것이어야 한다. 크롬이 쓸 이름이 비거나 PDF가 아니면 맡지 않는다.
 */
export function routedFilename(downloadFolder: string, item: DownloadLike): string | null {
  if (!isPdfDownload(item) || !fromKnownSite(item)) return null;
  const name = baseName(String(item.filename || '')).trim();
  if (!name || name === '.' || name === '..') return null;
  const folder = downloadFolder
    .trim()
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join('/');
  return `${folder}/${name}`;
}

export type AutoFixStatus = 'renamed' | 'unchanged' | 'skipped';

export type AutoFixSkip =
  /** 폴더 권한이 granted가 아님(D18 알림) */
  | 'permission'
  /** 고른 폴더가 없어졌거나 꺼졌다 */
  | 'off'
  /** 고른 폴더(맨 위)에 이름·크기가 맞는 파일이 없다(다른 곳에 저장됨, "저장 위치 묻기" 등) */
  | 'not-in-folder'
  /** 서지를 얻지 못함(detail에 이유) */
  | 'unresolved'
  /** 잠금·외부 모델 필요(자동으로는 묻지 않는다) */
  | 'needs-user'
  /** 이름을 바꾸지 못함(detail에 이유) */
  | 'rename-failed'
  /** 기록을 남기지 못해 바꾸지 않았다 */
  | 'journal';

export interface AutoFixLogEntry {
  at: number;
  downloadId: number;
  /** 다운로드된 이름 */
  file: string;
  status: AutoFixStatus;
  /** 바꾼 이름 */
  to?: string;
  reason?: AutoFixSkip;
  detail?: string;
}

export function parseAutoFixLog(value: unknown): AutoFixLogEntry[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is AutoFixLogEntry =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof entry.at === 'number' &&
          typeof entry.file === 'string' &&
          ['renamed', 'unchanged', 'skipped'].includes(entry.status),
      )
    : [];
}

/** 새 결과를 앞에 넣고 상한을 지킨다 */
export const appendAutoFixLog = (log: readonly AutoFixLogEntry[], entry: AutoFixLogEntry) =>
  [entry, ...log].slice(0, AUTO_FIX_LOG_MAX);

/**
 * 팝업 맨 위 알림(D18): 켜져 있고 고른 폴더가 있는데 쓰기 권한이 없으면 알린다.
 * skipped는 가장 최근부터 이어진 "권한 없음" 건너뜀 수(권한을 잃은 뒤 놓친 다운로드).
 */
export function autoFixAlert(input: {
  enabled: boolean;
  hasFolder: boolean;
  access: string;
  log: readonly AutoFixLogEntry[];
}): { skipped: number } | null {
  if (!input.enabled || !input.hasFolder || input.access === 'granted') return null;
  let skipped = 0;
  while (skipped < input.log.length && input.log[skipped]?.reason === 'permission') skipped++;
  return { skipped };
}

export interface AutoFixDeps {
  loadFolder(): Promise<StoredFolder | null>;
  /** 지금 설정과 저장 폴더(맡은 뒤에 꺼졌거나 바뀌었으면 하지 않는다) */
  readiness(folder: StoredFolder): Promise<AutoFixReadiness | 'disabled'>;
  /** 고른 폴더의 그 이름 파일로 서지를 결정한다(offscreen이 읽는다) */
  resolve(
    name: string,
    signal: AbortSignal | undefined,
    snapshot: { pickedAt: number; lastModified: number },
  ): Promise<ResolveOutcome>;
  naming(): Promise<NamingConfig>;
  journal: RenameJournal & { trimRuns(keep: number): Promise<number> };
  keepRuns: number;
  now?(): number;
}

/** 끝난 다운로드 하나(크롬의 최종 경로와 크기)를 고친다. 결과는 기록용 */
export async function autoFixDownload(
  download: {
    id: number;
    filename: string;
    fileSize: number;
    expected?: { pickedAt: number; lastModified: number } | undefined;
  },
  deps: AutoFixDeps,
  signal?: AbortSignal,
): Promise<AutoFixLogEntry> {
  const now = deps.now ?? Date.now;
  const file = baseName(download.filename);
  const entry = (status: AutoFixStatus, extra: Partial<AutoFixLogEntry> = {}): AutoFixLogEntry => ({
    at: now(),
    downloadId: download.id,
    file,
    status,
    ...extra,
  });
  const skip = (reason: AutoFixSkip, detail?: string) => entry('skipped', { reason, ...(detail ? { detail } : {}) });

  const folder = await deps.loadFolder().catch(() => null);
  if (!folder) return skip('off');
  if ((await deps.readiness(folder)) !== 'ready') return skip('off');
  let access: PermissionState | 'error';
  try {
    access = await folder.handle.queryPermission({ mode: 'readwrite' });
  } catch {
    access = 'error';
  }
  if (access !== 'granted') return skip('permission');
  const root = folder.handle as DirLike;
  // 맨 위에서 디스크 이름 그대로, 크기까지 같은 파일만(같은 이름의 다른 파일을 고치지 않는다)
  let found: File | undefined;
  try {
    const match = (await listEntries(root)).find(([name, handle]) => name === file && handle.kind === 'file');
    if (match) {
      const handle = match[1] as FileLike;
      const snapshot = await handle.getFile();
      if (snapshot.size === download.fileSize) found = snapshot;
    }
  } catch {
    return skip('permission');
  }
  if (!found) return skip('not-in-folder');

  const snapshot = { pickedAt: folder.pickedAt, lastModified: found.lastModified };
  if (
    download.expected &&
    (snapshot.pickedAt !== download.expected.pickedAt || snapshot.lastModified !== download.expected.lastModified)
  )
    return skip('not-in-folder');
  const outcome = await deps.resolve(file, signal, snapshot);
  if (outcome.status === 'locked' || outcome.status === 'needs-external-model')
    return skip('needs-user', outcome.status);
  if (outcome.status === 'needs-crossref-consent') return skip('unresolved', 'crossref-off');
  if (outcome.status !== 'resolved') return skip('unresolved', outcome.reason);
  const naming = await deps.naming();
  const desired = proposeName(outcome.fields, file, naming);
  if (!desired || nameKey(desired) === nameKey(file)) return entry('unchanged');

  // 서지를 찾는 동안 사용자가 폴더를 바꾸거나 같은 이름의 파일을 교체했을 수 있다.
  const latest = await deps.loadFolder().catch(() => null);
  if (!latest || latest.pickedAt !== folder.pickedAt || (await deps.readiness(latest)) !== 'ready') return skip('off');
  if ((await root.queryPermission({ mode: 'readwrite' }).catch(() => 'denied')) !== 'granted')
    return skip('permission');
  const current = await root
    .getFileHandle(file)
    .then((handle) => handle.getFile())
    .catch(() => null);
  if (!current || current.size !== found.size || current.lastModified !== found.lastModified)
    return skip('not-in-folder');

  const runId = `auto-${download.id}-${now()}`;
  const target = await intendedName(root, file, desired, naming.limits);
  const record = { runId, pickedAt: folder.pickedAt, dir: [], from: file, to: target, at: now() };
  let id: number;
  try {
    id = await deps.journal.begin(record);
  } catch {
    return skip('journal');
  }
  const result = await renameEntry(root, file, target, naming.limits);
  try {
    if (result.ok) await deps.journal.finish(id, { ...record, to: result.to, at: now() });
    else await deps.journal.drop(id);
  } catch {
    // 이름은 바뀌었는데 기록을 못 고쳤다: pending이 남아 6.8 되돌리기가 원래 이름이 없어졌는지로 정한다
  }
  await deps.journal.trimRuns(deps.keepRuns).catch(() => 0);
  if (!result.ok) return result.reason === 'unchanged' ? entry('unchanged') : skip('rename-failed', result.reason);
  return entry('renamed', { to: result.to });
}
