// 6.3(PLAN.md 12.2): 확장 화면(옵션 페이지 등)에서 pdf.js를 쓴다. 워커는 번들한 파일, 미리 정의된 CJK CMap은
// 빌드 때 복사한 자원(/pdfjs/cmaps/)이다(원격 로드 없음). pdf.js는 처음 쓸 때 불러온다(옵션 화면의 첫 로드를 무겁게 하지 않는다).
// 콘텐츠 스크립트·서비스 워커에서는 쓰지 않는다(check:build).
import { browser } from 'wxt/browser';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  documentParams,
  PDF_MAX_BYTES,
  PDF_TIMEOUT_MS,
  readPdf,
  type PdfJsLike,
  type PdfReadOptions,
  type PdfReadResult,
} from './reader';

export const PDF_CMAP_DIR = '/pdfjs/cmaps/';

export interface BrowserPdfReader {
  read(bytes: Uint8Array, signal?: AbortSignal): Promise<PdfReadResult>;
  /** 첫 쪽을 그림(JPEG)으로. 긴 변을 maxSide 픽셀 이하로 줄인다. 스캔본을 시각 모델에 보낼 때 쓴다. */
  renderFirstPage(bytes: Uint8Array, maxSide?: number, signal?: AbortSignal): Promise<Blob | null>;
  /** 같이 쓰던 워커를 닫는다 */
  dispose(): void;
}

type PdfJsModule = typeof import('pdfjs-dist');

/** 여러 파일을 읽을 때 워커 하나를 같이 쓴다(1.2MB 워커를 파일마다 띄우지 않는다). */
export async function createBrowserPdfReader(
  options: Omit<PdfReadOptions, 'pdfjs' | 'cMapUrl' | 'worker'> & { offscreen?: boolean } = {},
): Promise<BrowserPdfReader> {
  const pdfjs: PdfJsModule = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const worker = new pdfjs.PDFWorker();
  const cMapUrl = browser.runtime.getURL(PDF_CMAP_DIR as '/');
  const base = { ...options, pdfjs: pdfjs as unknown as PdfJsLike, cMapUrl, worker };
  return {
    read: (bytes, signal) => readPdf(bytes, base, signal),
    async renderFirstPage(bytes, maxSide = 1600, signal) {
      if (bytes.byteLength === 0 || bytes.byteLength > (options.maxBytes ?? PDF_MAX_BYTES)) return null;
      if (signal?.aborted) return null;
      const task = pdfjs.getDocument({ ...documentParams(bytes, base), disableFontFace: false });
      task.onPassword = () => void task.destroy().catch(() => undefined);
      // 읽기와 같은 시간 상한. 넘으면 문서를 닫아 그리기를 멈춘다.
      const timer = setTimeout(() => void task.destroy().catch(() => undefined), options.timeoutMs ?? PDF_TIMEOUT_MS);
      // 6.4: 취소하면 문서를 닫아 그리기를 멈춘다(시간 상한까지 기다리지 않는다)
      const onAbort = () => void task.destroy().catch(() => undefined);
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const page = await (await task.promise).getPage(1);
        const unit = page.getViewport({ scale: 1 });
        const scale = Math.min(4, maxSide / Math.max(unit.width, unit.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        // offscreen 문서는 animation frame이 오지 않아 기본 렌더링이 멈춘다.
        // PDF.js의 인쇄용 렌더링은 화면 갱신을 기다리지 않는다.
        await page.render({ canvas, viewport, intent: options.offscreen ? 'print' : 'display' }).promise;
        return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        await task.destroy().catch(() => undefined);
      }
    },
    dispose: () => worker.destroy(),
  };
}
