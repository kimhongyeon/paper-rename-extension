import { expect, it, vi, afterAll } from 'vitest';
const reader = { read: vi.fn(), renderFirstPage: vi.fn(), dispose: vi.fn() };
const resolve = vi.fn();
vi.mock('../../core/pdf/browser-pdf', () => ({ createBrowserPdfReader: async () => reader }));
vi.mock('../../core/pdf/browser-bib', () => ({ createBrowserBibResolver: () => ({ resolve }) }));
await import('./main');
const api = globalThis as unknown as {
  pdfCheck(s: string): Promise<unknown>;
  pdfResolve(s: string, consent: string): Promise<unknown>;
  pdfSequence(items: { base64: string; abortMs?: number }[]): Promise<unknown>;
};
afterAll(() => {
  for (const key of ['pdfCheck', 'pdfResolve', 'pdfSequence']) Reflect.deleteProperty(globalThis, key);
});
it('텍스트와 표지 크기를 돌려주며 표지가 없을 때도 워커를 닫는다', async () => {
  reader.read.mockResolvedValue('read');
  reader.renderFirstPage.mockResolvedValueOnce(new Blob(['PDF'], { type: 'image/jpeg' })).mockResolvedValueOnce(null);
  expect(await api.pdfCheck('QQ==')).toEqual({ read: 'read', image: { type: 'image/jpeg', size: 3 } });
  expect(reader.renderFirstPage).toHaveBeenCalledWith(new Uint8Array([65]), 800);
  expect(await api.pdfCheck('QQ==')).toEqual({ read: 'read', image: null });
  expect(reader.dispose).toHaveBeenCalledTimes(2);
});
it('서지 결정 실패 시에도 워커를 닫는다', async () => {
  reader.dispose.mockClear();
  resolve.mockRejectedValueOnce(new Error('failed'));
  await expect(api.pdfResolve('QQ==', 'denied')).rejects.toThrow('failed');
  expect(reader.dispose).toHaveBeenCalledOnce();
});
it('같은 워커에서 파일 순서와 개별 제한 시간을 지킨다', async () => {
  reader.read.mockReset().mockResolvedValueOnce('a').mockResolvedValueOnce('b');
  reader.dispose.mockClear();
  expect(await api.pdfSequence([{ base64: 'QQ==' }, { base64: 'Qg==', abortMs: 100 }])).toEqual(['a', 'b']);
  expect(reader.read.mock.calls[0]![1]).toBeUndefined();
  expect(reader.read.mock.calls[1]![1]).toHaveProperty('aborted', false);
  expect(reader.dispose).toHaveBeenCalledOnce();
});
