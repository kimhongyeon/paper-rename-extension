import { afterEach, expect, it, vi } from 'vitest';
import { createBrowserPdfReader, PDF_CMAP_DIR } from './browser-pdf';
const pdf = vi.hoisted(() => ({ getDocument: vi.fn(), dispose: vi.fn() }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  PDFWorker: class {
    destroy = pdf.dispose;
  },
  getDocument: pdf.getDocument,
}));
const bytes = new Uint8Array([1, 2, 3]);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
it('빈 파일, 크기 초과, 취소 요청은 렌더링 전에 거른다', async () => {
  const reader = await createBrowserPdfReader({ maxBytes: 2 });
  expect(await reader.read(bytes)).toEqual({ ok: false, reason: 'too-large' });
  expect(await reader.renderFirstPage(bytes)).toBeNull();
  expect(await reader.renderFirstPage(new Uint8Array())).toBeNull();
  expect(await reader.renderFirstPage(bytes.slice(1), 200, AbortSignal.abort())).toBeNull();
  expect(pdf.getDocument).not.toHaveBeenCalled();
  reader.dispose();
  expect(pdf.dispose).toHaveBeenCalledOnce();
});
it.each([true, false])('표지를 JPEG로 변환하고 워커는 다음 파일에 재사용한다 (offscreen=%s)', async (offscreen) => {
  const reader = await createBrowserPdfReader({ offscreen });
  const render = vi.fn(() => ({ promise: Promise.resolve() }));
  const getPage = vi.fn(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render,
  }));
  const destroy = vi.fn(async () => {});
  pdf.getDocument.mockReturnValue({ promise: Promise.resolve({ getPage }), destroy });
  const jpeg = new Blob([bytes], { type: 'image/jpeg' });
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(jpeg));
  for (const size of [400, 5000]) {
    expect(await reader.renderFirstPage(bytes, size)).toBe(jpeg);
    const height = Math.min(size, 3200);
    expect(render).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: offscreen ? 'print' : 'display',
        canvas: expect.objectContaining({ width: height * 0.75, height }),
      }),
    );
  }
  expect(getPage).toHaveBeenCalledWith(1);
  expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
  const [first, second] = pdf.getDocument.mock.calls;
  expect(first![0].worker).toBe(second![0].worker);
  expect(first![0].data).not.toBe(bytes);
  expect(first![0].cMapUrl).toContain(PDF_CMAP_DIR);
  expect(destroy).toHaveBeenCalledTimes(2);
  expect(pdf.dispose).not.toHaveBeenCalled();
  reader.dispose();
});
it.each(['timeout', 'abort', 'password'])('렌더링 중단 후 정리에 실패해도 null을 반환한다 (%s)', async (reason) => {
  vi.useFakeTimers();
  const reader = await createBrowserPdfReader({ timeoutMs: 100 });
  const pending = Promise.withResolvers<never>();
  const task = {
    promise: pending.promise,
    onPassword: () => {},
    destroy: vi.fn(async () => {
      pending.reject(new Error('closed'));
      throw new Error('already closed');
    }),
  };
  pdf.getDocument.mockReturnValue(task);
  const c = new AbortController();
  const result = reader.renderFirstPage(bytes, 800, c.signal);
  if (reason === 'timeout') await vi.advanceTimersByTimeAsync(100);
  else if (reason === 'abort') c.abort();
  else task.onPassword();
  expect(await result).toBeNull();
  expect(task.destroy).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  reader.dispose();
});
