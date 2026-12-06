// 6.3(PLAN.md 12.2): PDF의 문서 속성·앞 두 쪽 글·DOI·글자 층 상태를 읽는다. pdf.js 모듈은 밖에서 받는다
// (확장 화면은 브라우저 빌드와 번들한 워커, 시험은 Node용 legacy 빌드). PDF는 믿을 수 없는 입력이라 크기·시간 상한을 두고,
// 암호가 걸린 문서는 암호를 묻지 않고 끝낸다(onPassword에서 바로 닫는다. 6.5.438은 처리기가 없어도 PasswordException으로 끝나지만
// 버전마다 다를 수 있어 둘 다 encrypted로 본다).
import { pageText, pickDoi, textStatus, type DoiCandidate, type PageText, type TextStatus } from './pdf-text';

/** pdf.js에서 쓰는 부분만(타입을 pdfjs-dist에 묶지 않아 시험에서 가짜를 넣을 수 있다) */
export interface PdfJsLike {
  getDocument(params: Record<string, unknown>): PdfLoadingTaskLike;
}
export interface PdfLoadingTaskLike {
  promise: Promise<PdfDocumentLike>;
  onPassword?: ((update: (password: string) => void, reason: number) => void) | null;
  destroy(): Promise<void>;
}
export interface PdfDocumentLike {
  numPages: number;
  getMetadata(): Promise<{ info?: unknown; metadata?: { get(name: string): unknown } | null }>;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: readonly unknown[] }> }>;
}

export interface PdfReadOptions {
  pdfjs: PdfJsLike;
  /** 미리 정의된 CJK CMap 자원 주소(끝에 /). 없으면 그런 글꼴의 글자는 빠진다. */
  cMapUrl?: string;
  /** 여러 파일을 읽을 때 같이 쓰는 pdf.js 워커(PDFWorker). 없으면 문서마다 만든다. */
  worker?: unknown;
  maxBytes?: number;
  timeoutMs?: number;
  /** 읽을 쪽 수(앞에서부터) */
  pages?: number;
}

export const PDF_MAX_BYTES = 100 * 1024 * 1024;
export const PDF_TIMEOUT_MS = 20_000;

export interface PdfInfo {
  title: string;
  author: string;
}

export type PdfReadResult =
  | {
      ok: true;
      info: PdfInfo;
      numPages: number;
      pages: string[];
      doi: string;
      doiCandidates: DoiCandidate[];
      textStatus: TextStatus;
    }
  | { ok: false; reason: PdfReadFailure };

export type PdfReadFailure = 'too-large' | 'empty' | 'encrypted' | 'invalid' | 'timeout' | 'aborted' | 'error';

const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/**
 * 문서 열기 옵션: 글꼴을 페이지에 올리지 않고(글자 추출만), XFA·스크립트는 쓰지 않는다.
 * 7.2: WebAssembly도 쓰지 않는다(useWasm: false). pdf.js는 PDF 안의 PostScript 함수를 그 자리에서 wasm으로 컴파일해 돌리려 하는데,
 * 이는 확장 파일에 없는 코드를 실행하는 것이다(크롬 웹 스토어는 원격 코드에 WASM을 넣는다). 끄면 pdf.js가 같은 함수를 JS로 계산한다.
 * wasm 디코더(openjpeg·qcms 등)는 wasmUrl을 주지 않아 원래 쓰이지 않는다(docs/store/remote-code.md).
 */
export function documentParams(
  bytes: Uint8Array,
  opts: Pick<PdfReadOptions, 'cMapUrl' | 'worker'>,
): Record<string, unknown> {
  return {
    // pdf.js는 넘긴 버퍼를 워커로 옮겨(transfer) 원래 배열이 비게 된다. 부른 쪽이 해시·검증에 다시 쓰므로 복사본을 넘긴다.
    data: bytes.slice(),
    enableXfa: false,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    useWasm: false,
    stopAtErrors: false,
    verbosity: 0,
    ...(opts.cMapUrl ? { cMapUrl: opts.cMapUrl, cMapPacked: true } : {}),
    ...(opts.worker ? { worker: opts.worker } : {}),
  };
}

export async function readPdf(bytes: Uint8Array, opts: PdfReadOptions, signal?: AbortSignal): Promise<PdfReadResult> {
  const maxBytes = opts.maxBytes ?? PDF_MAX_BYTES;
  if (bytes.byteLength === 0) return { ok: false, reason: 'empty' };
  if (bytes.byteLength > maxBytes) return { ok: false, reason: 'too-large' };
  if (signal?.aborted) return { ok: false, reason: 'aborted' };

  let task: PdfLoadingTaskLike;
  try {
    task = opts.pdfjs.getDocument(documentParams(bytes, opts));
  } catch {
    return { ok: false, reason: 'error' };
  }
  let encrypted = false;
  task.onPassword = () => {
    encrypted = true;
    void task.destroy().catch(() => undefined);
  };

  let stop: (reason: PdfReadFailure) => void = () => undefined;
  const stopped = new Promise<PdfReadFailure>((resolve) => (stop = resolve));
  const timer = setTimeout(() => stop('timeout'), opts.timeoutMs ?? PDF_TIMEOUT_MS);
  const onAbort = () => stop('aborted');
  signal?.addEventListener('abort', onAbort, { once: true });

  const work = (async (): Promise<PdfReadResult> => {
    const doc = await task.promise;
    const meta = await doc.getMetadata().catch(() => ({ info: undefined, metadata: undefined }));
    const info = record(meta.info);
    const pageCount = Math.min(opts.pages ?? 2, doc.numPages);
    const read: PageText[] = [];
    for (let n = 1; n <= pageCount; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      read.push(pageText(content.items.filter((i): i is { str: string } => typeof record(i).str === 'string')));
    }
    const xmp = meta.metadata
      ? [...list(meta.metadata.get('prism:doi')), ...list(meta.metadata.get('dc:identifier'))]
      : [];
    const pages = read.map((p) => p.text);
    const picked = pickDoi({ xmp, info: [info.doi, info.DOI, info.Subject, info.Keywords], pages });
    return {
      ok: true,
      info: { title: str(info.Title), author: str(info.Author) },
      numPages: doc.numPages,
      pages,
      doi: picked.doi,
      doiCandidates: picked.candidates,
      textStatus: textStatus(read),
    };
  })();

  try {
    const result = await Promise.race([work, stopped]);
    if (typeof result === 'string') return { ok: false, reason: result };
    return result;
  } catch (error) {
    if (encrypted || record(error).name === 'PasswordException') return { ok: false, reason: 'encrypted' };
    const name = str(record(error).name);
    if (name === 'InvalidPDFException' || name === 'MissingPDFException' || name === 'FormatError')
      return { ok: false, reason: 'invalid' };
    return { ok: false, reason: 'error' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    work.catch(() => undefined);
    // 문서를 닫는다(시간이 넘었거나 취소했으면 워커의 일도 멈춘다). 같이 쓰는 워커는 닫히지 않는다.
    await task.destroy().catch(() => undefined);
  }
}
