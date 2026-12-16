import { createFakeFs } from '../../../tests/helpers/fake-fs';
import { expect, it, vi } from 'vitest';
import { OFFSCREEN_PDF_MESSAGE } from '../../core/library/offscreen-pdf';
const m = vi.hoisted(() => ({ add: vi.fn(), load: vi.fn(), reader: vi.fn() }));
vi.mock('wxt/browser', () => ({ browser: { runtime: { id: 'ext', onMessage: { addListener: m.add } } } }));
vi.mock('../../core/library/folder-store', () => ({ createFolderStore: () => ({ load: m.load }) }));
vi.mock('../../core/pdf/browser-pdf', () => ({ createBrowserPdfReader: m.reader }));
it('자체 워커의 파일 읽기 요청만 받으며 오류는 null로 응답한다', async () => {
  await import('./main');
  const handle = m.add.mock.calls[0]![0];
  const request = { type: OFFSCREEN_PDF_MESSAGE, op: 'read', name: 'paper.pdf' },
    sender = { id: 'ext' },
    reply = vi.fn();
  expect(handle({}, sender, reply)).toBe(false);
  expect(handle(request, { id: 'other' }, reply)).toBe(false);
  expect(handle(request, { ...sender, tab: {} }, reply)).toBe(false);
  expect(m.load).not.toHaveBeenCalled();
  m.load.mockResolvedValueOnce(null);
  expect(handle(request, sender, reply)).toBe(true);
  await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ ok: false, reason: 'no-file' }));
  vi.stubGlobal('indexedDB', {});
  m.load.mockResolvedValueOnce(null);
  handle({ ...request, inbox: true }, sender, reply);
  await vi.waitFor(() => expect(m.load).toHaveBeenCalledTimes(2));
  vi.unstubAllGlobals();
  const fake = createFakeFs();
  fake.put('paper.pdf', 'PDF');
  m.load.mockResolvedValue({ handle: fake.root });
  m.reader.mockRejectedValueOnce(new Error());
  handle(request, sender, reply);
  await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(null));
});
