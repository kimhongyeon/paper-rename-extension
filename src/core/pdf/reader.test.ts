import { describe, expect, it, vi } from 'vitest';
import { readPdf, type PdfDocumentLike, type PdfJsLike, type PdfLoadingTaskLike } from './reader';

const bytes = new Uint8Array([1]);

describe('PDF 리더 오류 처리', () => {
  it.each(['InvalidPDFException', 'MissingPDFException', 'FormatError', 'OtherError'])(
    '%s 오류를 구분하고 닫기 오류도 삼킨다',
    async (name) => {
      const task: PdfLoadingTaskLike = {
        promise: Promise.reject({ name }),
        destroy: vi.fn().mockRejectedValue(new Error('close failed')),
      };
      expect(await readPdf(bytes, { pdfjs: { getDocument: () => task } })).toEqual({
        ok: false,
        reason: name === 'OtherError' ? 'error' : 'invalid',
      });
      expect(task.destroy).toHaveBeenCalledOnce();
    },
  );

  it('암호 요청이 오면 문서를 닫고 암호화 오류로 처리한다', async () => {
    let reject!: (error: Error) => void;
    const task: PdfLoadingTaskLike = {
      promise: new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
    const result = readPdf(bytes, { pdfjs: { getDocument: () => task } });
    task.onPassword?.(() => undefined, 1);
    reject(new Error('password required'));
    expect(await result).toEqual({ ok: false, reason: 'encrypted' });
    expect(task.destroy).toHaveBeenCalledTimes(2);
  });

  it('메타데이터를 읽지 못해도 페이지 텍스트를 보존한다', async () => {
    const doc: PdfDocumentLike = {
      numPages: 1,
      getMetadata: vi.fn().mockRejectedValue(new Error('metadata error')),
      getPage: vi.fn().mockResolvedValue({ getTextContent: async () => ({ items: [{ str: 'A readable page' }] }) }),
    };
    const pdfjs: PdfJsLike = { getDocument: () => ({ promise: Promise.resolve(doc), destroy: async () => undefined }) };
    expect(await readPdf(bytes, { pdfjs })).toMatchObject({
      ok: true,
      info: { title: '', author: '' },
      pages: ['A readable page'],
    });
  });

  it('XMP 단일 DOI와 배열 식별자를 읽고 잘못된 문서 속성은 빈 글자로 처리한다', async () => {
    const doc: PdfDocumentLike = {
      numPages: 0,
      getMetadata: async () => ({
        info: { Title: 42, Author: null },
        metadata: { get: (key) => (key === 'prism:doi' ? '10.1234/example' : ['other']) },
      }),
      getPage: vi.fn(),
    };
    const pdfjs: PdfJsLike = { getDocument: () => ({ promise: Promise.resolve(doc), destroy: async () => undefined }) };
    expect(await readPdf(bytes, { pdfjs })).toMatchObject({
      ok: true,
      info: { title: '', author: '' },
      doi: '10.1234/example',
    });
  });
});

it('암호 요청 중 문서 종료에 실패해도 암호화 상태를 반환한다', async () => {
  let reject!: (reason: Error) => void;
  const task: PdfLoadingTaskLike = {
    promise: new Promise((_resolve, rejectPromise) => {
      reject = rejectPromise;
    }),
    destroy: vi.fn().mockRejectedValue(new Error('close failed')),
  };
  const result = readPdf(bytes, { pdfjs: { getDocument: () => task } });
  task.onPassword?.(() => undefined, 1);
  reject(new Error('password required'));
  expect(await result).toEqual({ ok: false, reason: 'encrypted' });
  expect(task.destroy).toHaveBeenCalledTimes(2);
});
