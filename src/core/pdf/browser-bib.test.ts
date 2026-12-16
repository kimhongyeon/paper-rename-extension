// 6.4: 확장 화면의 사슬 연결. llm-run 메시지(실행 ID·취소), 응답 모양 검사, 첫 쪽 그림 → base64.
import { describe, expect, it, vi } from 'vitest';
import { blobToBase64, createBrowserBibResolver, messageRunTask } from './browser-bib';
import type { PdfReadResult } from './reader';

const SCANNED: PdfReadResult = {
  ok: true,
  info: { title: '', author: '' },
  numPages: 1,
  pages: [''],
  doi: '',
  doiCandidates: [],
  textStatus: 'scanned',
};

describe('messageRunTask', () => {
  it('실행 ID를 붙여 llm-run을 보내고 답을 그대로 돌려준다', async () => {
    const send = vi.fn(async () => ({ ok: true, value: { title: 'T' }, provider: 'openai' }));
    const run = messageRunTask(send, () => 'run-a');
    expect(await run('pdf-bib', { text: 'x' })).toEqual({ ok: true, value: { title: 'T' }, provider: 'openai' });
    expect(send).toHaveBeenCalledWith({ type: 'llm-run', task: 'pdf-bib', input: { text: 'x' }, runId: 'run-a' });
  });

  it('응답이 없거나 모양이 틀리면 error, 실패 이유는 그대로', async () => {
    expect(
      await messageRunTask(
        async () => undefined,
        () => 'r',
      )('pdf-bib', { text: 'x' }),
    ).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(
      await messageRunTask(
        async () => ({ ok: true, value: 1 }),
        () => 'r',
      )('pdf-bib', { text: 'x' }),
    ).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(
      await messageRunTask(
        async () => Promise.reject(new Error('no receiver')),
        () => 'r',
      )('pdf-bib', { text: 'x' }),
    ).toEqual({ ok: false, reason: 'error' });
    expect(
      await messageRunTask(
        async () => ({ ok: false, reason: 'locked' }),
        () => 'r',
      )('pdf-bib', { text: 'x' }),
    ).toEqual({ ok: false, reason: 'locked' });
  });

  it('취소하면 같은 실행 ID로 llm-cancel을 보내고 기다리지 않고 aborted', async () => {
    const sent: Record<string, unknown>[] = [];
    const send = vi.fn((message: Record<string, unknown>) => {
      sent.push(message);
      return message.type === 'llm-run' ? new Promise(() => undefined) : Promise.resolve({ ok: true, cancelled: true });
    });
    const controller = new AbortController();
    const pending = messageRunTask(send, () => 'run-b')('ocr-bib', { text: 'x' }, controller.signal);
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'aborted' });
    expect(sent).toEqual([
      { type: 'llm-run', task: 'ocr-bib', input: { text: 'x' }, runId: 'run-b' },
      { type: 'llm-cancel', runId: 'run-b' },
    ]);
    expect(await messageRunTask(send, () => 'run-c')('pdf-bib', { text: 'x' }, controller.signal)).toEqual({
      ok: false,
      reason: 'aborted',
    });
    expect(sent).toHaveLength(2);
  });
});

describe('createBrowserBibResolver', () => {
  it('스캔본은 첫 쪽 그림을 JPEG base64로 ocr-bib에 넘기고, 그리기에 취소 신호를 넘긴다', async () => {
    const send = vi.fn(async () => ({ ok: false, reason: 'not-configured' }));
    const renderSignals: (AbortSignal | undefined)[] = [];
    const resolver = createBrowserBibResolver({
      reader: {
        read: async () => SCANNED,
        renderFirstPage: async (_bytes, _maxSide, signal) => {
          renderSignals.push(signal);
          return new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
        },
      },
      crossrefConsent: 'granted',
      send,
      newRunId: () => 'run-d',
    });
    const controller = new AbortController();
    expect(await resolver.resolve(new Uint8Array([1]), controller.signal)).toEqual({
      status: 'needs-external-model',
      reason: 'not-configured',
    });
    expect(send).toHaveBeenCalledWith({
      type: 'llm-run',
      task: 'ocr-bib',
      input: { image: { mediaType: 'image/jpeg', base64: '/9j/' } },
      runId: 'run-d',
    });
    expect(renderSignals).toEqual([controller.signal]);
  });

  it('blobToBase64는 큰 그림도 조각으로 바꾼다', async () => {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 256);
    const base64 = await blobToBase64(new Blob([bytes]));
    expect(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))).toEqual(bytes);
  });
});

it('취소 전달 시 워커가 닫혀도 호출은 중단된다', async () => {
  const control = new AbortController();
  const send = vi
    .fn()
    .mockReturnValueOnce(new Promise(() => {}))
    .mockRejectedValueOnce(new Error('closed'));
  const result = messageRunTask(send, () => 'job')('pdf-bib', {}, control.signal);
  control.abort();
  expect(await result).toEqual({ ok: false, reason: 'aborted' });
  expect(send).toHaveBeenLastCalledWith({ type: 'llm-cancel', runId: 'job' });
});
it('기본 Crossref와 모델 메시지 경로를 거치고 표지를 읽지 못하면 전송하지 않는다', async () => {
  const { browser } = await import('wxt/browser');
  const send = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  try {
    const read = async (): Promise<PdfReadResult> => ({
      ...SCANNED,
      doiCandidates: [{ doi: '10.1234/abc', source: 'xmp', labelled: true }],
    });
    const renderFirstPage = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Blob(['test']));
    const resolver = createBrowserBibResolver({ reader: { read, renderFirstPage }, crossrefConsent: 'granted' });
    expect(await resolver.resolve(new Uint8Array([1]))).toEqual({ status: 'unresolved', reason: 'render-failed' });
    expect(send).not.toHaveBeenCalled();
    await resolver.resolve(new Uint8Array([2]));
    expect(fetch).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ task: 'ocr-bib', runId: expect.any(String) }));
  } finally {
    send.mockRestore();
    vi.unstubAllGlobals();
  }
});
