// 폴더 정리의 스캔(PLAN.md 12.4 2번, 6.5): 고른 폴더와 하위 폴더(깊이 4까지)의 PDF. 이름은 그 자리에서 바꾼다(옮기기는 6.6~6.7).
// 숨김 항목(점으로 시작, 크롬의 쓰기 임시 파일 `.crswap` 포함)은 보지 않는다. 폴더마다 모든 항목 이름을 함께 돌려준다
// (미리보기에서 같은 이름을 피하는 데 쓴다. 실행은 바꾸기 직전에 다시 읽는다).
import { listEntries, type DirLike, type FileLike } from './fs-handles';

/** 고른 폴더 아래로 내려가는 하위 폴더 단계 수(12.4) */
export const SCAN_MAX_DEPTH = 4;
/** 한 번에 다루는 PDF 수 상한(넘으면 앞의 것만, truncated) */
export const SCAN_MAX_FILES = 2000;

export interface ScannedPdf {
  /** 폴더 안 경로(`하위/이름.pdf`). 미리보기 줄의 ID */
  id: string;
  dir: DirLike;
  /** 고른 폴더에서 하위 폴더까지(디스크 이름) */
  dirPath: string[];
  /** 디스크 이름 */
  name: string;
  handle: FileLike;
}

/** 폴더 구조(12.4 2번): 고른 폴더(빈 경로)와 하위 폴더. 옮길 곳의 핸들은 여기서만 얻는다(모델·사용자가 준 경로 글로 찾지 않는다) */
export interface ScannedFolder {
  key: string;
  dirPath: string[];
  handle: DirLike;
  /** 폴더 안 PDF 이름 표본(앞에서 FOLDER_SAMPLE_SIZE개, 6.7 분류에 쓴다) */
  samples: string[];
}

export const FOLDER_SAMPLE_SIZE = 5;

export interface ScanResult {
  files: ScannedPdf[];
  folders: ScannedFolder[];
  /** 폴더 열쇠(dirPath를 '/'로 이음) → 그 폴더의 모든 항목 이름 */
  names: Map<string, string[]>;
  truncated: boolean;
  /** 읽지 못한 하위 폴더 수 */
  unreadable: number;
}

export const dirKeyOf = (dirPath: readonly string[]): string => dirPath.join('/');

const byName = (a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0]);

export async function scanFolder(
  root: DirLike,
  options: { maxDepth?: number; maxFiles?: number; signal?: AbortSignal } = {},
): Promise<ScanResult> {
  const maxDepth = options.maxDepth ?? SCAN_MAX_DEPTH;
  const maxFiles = options.maxFiles ?? SCAN_MAX_FILES;
  const result: ScanResult = { files: [], folders: [], names: new Map(), truncated: false, unreadable: 0 };

  async function walk(dir: DirLike, dirPath: string[]): Promise<void> {
    if (options.signal?.aborted || result.truncated) return;
    let entries: [string, DirLike | FileLike][];
    try {
      entries = (await listEntries(dir)).sort(byName);
    } catch (error) {
      if (!dirPath.length) throw error;
      result.unreadable++;
      return;
    }
    result.names.set(
      dirKeyOf(dirPath),
      entries.map(([name]) => name),
    );
    const samples = entries
      .filter(([name, handle]) => handle.kind === 'file' && !name.startsWith('.') && /\.pdf$/i.test(name))
      .slice(0, FOLDER_SAMPLE_SIZE)
      .map(([name]) => name);
    result.folders.push({ key: dirKeyOf(dirPath), dirPath, handle: dir, samples });
    const subdirs: [string, DirLike][] = [];
    for (const [name, handle] of entries) {
      if (name.startsWith('.')) continue;
      if (handle.kind === 'directory') subdirs.push([name, handle]);
      else if (/\.pdf$/i.test(name)) {
        if (result.files.length >= maxFiles) {
          result.truncated = true;
          return;
        }
        result.files.push({ id: [...dirPath, name].join('/'), dir, dirPath, name, handle });
      }
    }
    if (dirPath.length >= maxDepth) return;
    for (const [name, handle] of subdirs) await walk(handle, [...dirPath, name]);
  }

  await walk(root, []);
  return result;
}
