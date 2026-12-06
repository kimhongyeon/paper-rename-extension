// 폴더 정리의 분석(PLAN.md 12.4 3번, 6.5): 스캔한 PDF를 하나씩 서지 결정 사슬(12.3)에 넣고 새 이름을 짓는다.
// - 결과는 크기 + 수정 시각 + 앞부분(64KB) SHA-256으로 기억한다(화면이 열려 있는 동안. 같은 파일을 다시 분석하지 않는다).
//   서지를 얻은 것과 읽지 못한 것만 기억한다(허락·잠금·외부 모델 필요·모델 실패는 답이나 설정이 바뀌면 달라진다).
// - 새 이름은 다운로드와 같은 프리셋·길이 규칙으로 짓되 폴더 접두사는 붙이지 않는다(그 자리에서 이름만 바꾼다).
import { renderPaperFilename } from '../format/filename';
import type { Template } from '../format/template';
import type { PaperFields } from '../extract/standard/meta-tags';
import { PDF_MAX_BYTES } from '../pdf/reader';
import type { ResolveOutcome } from '../pdf/resolve-bib';
import { normalizeNewName, type NameLimits } from './rename-plan';
import type { ScannedPdf } from './scan';

export const CACHE_HEAD_BYTES = 64 * 1024;

export interface AnalyzeOptions {
  resolve(bytes: Uint8Array, signal?: AbortSignal): Promise<ResolveOutcome>;
  cache?: Map<string, ResolveOutcome>;
  signal?: AbortSignal;
  onProgress?(done: number, total: number, file: ScannedPdf, outcome: ResolveOutcome): void;
}

async function cacheKey(file: File, bytes: Uint8Array): Promise<string> {
  const head = bytes.slice(0, CACHE_HEAD_BYTES);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', head));
  return `${file.size}:${file.lastModified}:${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const cacheable = (outcome: ResolveOutcome) =>
  outcome.status === 'resolved' || (outcome.status === 'unresolved' && outcome.reason === 'read-failed');

/** 파일 하나 */
export async function analyzeOne(
  file: ScannedPdf,
  options: Pick<AnalyzeOptions, 'resolve' | 'cache' | 'signal'>,
): Promise<ResolveOutcome> {
  let blob: File;
  try {
    blob = await file.handle.getFile();
  } catch {
    return { status: 'unresolved', reason: 'read-failed', detail: 'unreadable' };
  }
  // 읽기 전에 거른다(아주 큰 파일을 메모리에 올리지 않는다)
  if (blob.size > PDF_MAX_BYTES) return { status: 'unresolved', reason: 'read-failed', detail: 'too-large' };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await blob.arrayBuffer());
  } catch {
    return { status: 'unresolved', reason: 'read-failed', detail: 'unreadable' };
  }
  // 열쇠를 먼저 만든다(pdf.js는 넘긴 배열을 비울 수 있다, 12.2 결과)
  const key = options.cache ? await cacheKey(blob, bytes) : '';
  const cached = options.cache?.get(key);
  if (cached) return cached;
  const outcome = await options.resolve(bytes.slice(), options.signal);
  if (options.cache && cacheable(outcome)) options.cache.set(key, outcome);
  return outcome;
}

/** 차례로 분석한다. 취소하면 거기서 멈추고 그때까지의 결과를 돌려준다 */
export async function analyzeFiles(
  files: readonly ScannedPdf[],
  options: AnalyzeOptions,
): Promise<Map<string, ResolveOutcome>> {
  const results = new Map<string, ResolveOutcome>();
  for (const file of files) {
    if (options.signal?.aborted) break;
    const outcome = await analyzeOne(file, options);
    if (outcome.status === 'unresolved' && outcome.reason === 'aborted') break;
    results.set(file.id, outcome);
    options.onProgress?.(results.size, files.length, file, outcome);
  }
  return results;
}

export interface NamingConfig {
  preset: Template;
  maxFilenameLength: number;
  limits: NameLimits;
}

/** 서지 → 새 이름(정리한 뒤, `.pdf`). 프리셋 결과가 비면 지금 이름을 쓴다(그러면 바뀌지 않음) */
export function proposeName(fields: PaperFields, currentName: string, config: NamingConfig): string | null {
  const rendered = renderPaperFilename(
    { ...fields, originalFilename: currentName },
    { preset: config.preset, maxFilenameLength: config.maxFilenameLength, downloadFolder: '' },
    null,
    { maxBytes: config.limits.maxBytes },
  );
  return normalizeNewName(rendered, config.limits);
}
