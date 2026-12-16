// 6.9(PLAN.md 12.5, V32 (가) — 사용자 결정 2026-12-06): 서비스 워커에는 Worker가 없어 pdf.js를 보통 방식으로 못 쓴다.
// 자동 보정은 offscreen 문서에서 PDF를 읽는다. 워커는 파일 이름만 보내고, offscreen이 고른 폴더(IndexedDB의 핸들)에서 그 파일을
// 직접 열어 읽는다(PDF 바이트를 메시지로 보내지 않는다). 돌려주는 것은 읽은 결과(앞 두 쪽 글·DOI)와, 필요할 때 첫 쪽 그림(base64)뿐.
// offscreen은 이 확장의 다른 메시지도 받으므로 이 종류만 받고, 탭에서 온 것(콘텐츠 스크립트)은 받지 않는다.
import type { PdfReadResult } from '../pdf/reader';
import type { PageImage } from '../pdf/resolve-bib';
import type { StoredFolder } from './folder-store';
import { listEntries, type DirLike, type FileLike } from './fs-handles';

export const OFFSCREEN_PDF_MESSAGE = 'paper-rename-offscreen-pdf';
export const OFFSCREEN_PATH = '/offscreen.html';

export type OffscreenPdfRequest =
  | { type: typeof OFFSCREEN_PDF_MESSAGE; op: 'read'; name: string; inbox?: boolean }
  | { type: typeof OFFSCREEN_PDF_MESSAGE; op: 'render'; name: string; inbox?: boolean }
  | { type: typeof OFFSCREEN_PDF_MESSAGE; op: 'release' };

export type OffscreenReadResponse = PdfReadResult | { ok: false; reason: 'no-file' | 'permission' };

export interface OffscreenReader {
  read(bytes: Uint8Array): Promise<PdfReadResult>;
  renderFirstPage(bytes: Uint8Array): Promise<Blob | null>;
  dispose(): void;
}

export function isOffscreenPdfRequest(message: unknown): message is OffscreenPdfRequest {
  const m = message as Partial<OffscreenPdfRequest> | null;
  if (!m || typeof m !== 'object' || m.type !== OFFSCREEN_PDF_MESSAGE) return false;
  if (m.op === 'release') return true;
  return (m.op === 'read' || m.op === 'render') && typeof (m as { name?: unknown }).name === 'string';
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** offscreen 쪽: 요청을 받아 고른 폴더의 파일을 읽는다. 읽은 바이트는 그림 요청을 위해 하나만 기억한다 */
export function createOffscreenPdfHandler(deps: {
  loadFolder(inbox: boolean): Promise<StoredFolder | null>;
  createReader(): Promise<OffscreenReader>;
}) {
  let reader: Promise<OffscreenReader> | null = null;
  let cached: { name: string; inbox: boolean; bytes: Uint8Array } | null = null;
  const getReader = () => (reader ??= deps.createReader());

  async function bytesOf(name: string, inbox: boolean): Promise<Uint8Array | 'no-file' | 'permission'> {
    if (cached?.name === name && cached.inbox === inbox) return cached.bytes;
    const folder = await deps.loadFolder(inbox).catch(() => null);
    if (!folder) return 'no-file';
    try {
      if ((await folder.handle.queryPermission({ mode: 'readwrite' })) !== 'granted') return 'permission';
      const entry = (await listEntries(folder.handle as DirLike)).find(
        ([entryName, handle]) => entryName === name && handle.kind === 'file',
      );
      if (!entry) return 'no-file';
      const bytes = new Uint8Array(await (await (entry[1] as FileLike).getFile()).arrayBuffer());
      cached = { name, bytes, inbox };
      return bytes;
    } catch {
      return 'permission';
    }
  }

  return async (request: OffscreenPdfRequest): Promise<OffscreenReadResponse | PageImage | null | true> => {
    if (request.op === 'release') {
      cached = null;
      (await reader)?.dispose();
      reader = null;
      return true;
    }
    const bytes = await bytesOf(request.name, request.inbox === true);
    if (request.op === 'read') {
      if (typeof bytes === 'string') return { ok: false, reason: bytes };
      return (await getReader()).read(bytes);
    }
    if (typeof bytes === 'string') return null;
    const blob = await (await getReader()).renderFirstPage(bytes);
    return blob ? { mediaType: 'image/jpeg', base64: await toBase64(blob) } : null;
  };
}

/** 워커 쪽: offscreen 문서를 띄우고(없으면) 요청을 보낸다 */
export function createOffscreenPdfClient(api: {
  send(message: OffscreenPdfRequest): Promise<unknown>;
  ensure(): Promise<void>;
}) {
  const send = async (message: OffscreenPdfRequest) => {
    await api.ensure();
    return api.send(message);
  };
  return {
    async read(name: string, inbox?: boolean): Promise<OffscreenReadResponse> {
      const response = (await send({ type: OFFSCREEN_PDF_MESSAGE, op: 'read', name, inbox }).catch(() => null)) as
        OffscreenReadResponse | null | undefined;
      return response && typeof response === 'object' && 'ok' in response ? response : { ok: false, reason: 'error' };
    },
    async render(name: string, inbox?: boolean): Promise<PageImage | null> {
      const response = (await send({ type: OFFSCREEN_PDF_MESSAGE, op: 'render', name, inbox }).catch(() => null)) as
        PageImage | null | undefined;
      return response && typeof response.base64 === 'string' ? response : null;
    },
    async release(): Promise<void> {
      await send({ type: OFFSCREEN_PDF_MESSAGE, op: 'release' }).catch(() => undefined);
    },
  };
}
