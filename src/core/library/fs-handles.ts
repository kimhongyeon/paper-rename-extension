// 폴더 정리가 쓰는 File System Access 핸들의 일부(PLAN.md 12.1 결과). 시험은 tests/helpers/fake-fs.ts의 가짜를 넘긴다.
import type { FolderHandle } from './folder-store';

export interface WritableLike {
  write(data: Blob | ArrayBuffer | Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface FileLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<WritableLike>;
  /** 크롬 111+: move(이름)는 같은 폴더 안 이름 변경, move(폴더, 이름)는 다른 폴더로 옮기기. ⚠️ 같은 이름이 있으면 덮어쓴다 */
  move?(nameOrDir: string | DirLike, name?: string): Promise<void>;
}

export interface DirLike extends FolderHandle {
  entries(): AsyncIterable<[string, DirLike | FileLike]>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileLike>;
  /** ⚠️ create:true는 같은 이름(대소문자 무시) 폴더가 있으면 그것을 돌려준다 */
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirLike>;
  removeEntry(name: string): Promise<void>;
}

/** 폴더 안의 디스크 이름과 핸들(handle.name은 넘긴 문자열이라 이름은 entries()에서 읽는다) */
export async function listEntries(dir: DirLike): Promise<[string, DirLike | FileLike][]> {
  const out: [string, DirLike | FileLike][] = [];
  for await (const entry of dir.entries()) out.push(entry);
  return out;
}

export const errorName = (error: unknown): string =>
  error && typeof error === 'object' && typeof (error as { name?: unknown }).name === 'string'
    ? (error as { name: string }).name
    : '';
