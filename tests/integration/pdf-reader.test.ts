// @vitest-environment node
// 6.3(PLAN.md 12.2): 코드로 만든 PDF를 실제 pdf.js(Node용 legacy 빌드)로 읽는다. 확장 화면에서의 워커·CMap 자원은 e2e가 본다.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as pdfjsModule from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdf, type PdfJsLike } from '../../src/core/pdf/reader';
import { buildPdf, type PdfText } from '../helpers/pdf-builder';

const pdfjs = pdfjsModule as unknown as PdfJsLike;
const cMapUrl = path.resolve('node_modules/pdfjs-dist/cmaps') + '/';
const body = (y: number, n = 6): PdfText[] =>
  Array.from({ length: n }, (_, i) => ({ text: 'Coastal sediment transport modelling', x: 72, y: y - i * 14 }));

describe('PDF 읽기(6.3)', () => {
  it('문서 속성과 앞 두 쪽 글, 1쪽의 DOI를 읽고, 부른 쪽의 바이트는 그대로 둔다', async () => {
    const bytes = buildPdf({
      info: { Title: '해안 퇴적물 이동', Author: '김연구' },
      pages: [
        { texts: [{ text: 'DOI: 10.1234/ceL.2025.001', x: 72, y: 780 }, ...body(760)] },
        { texts: [{ text: 'References 10.9999/other', x: 72, y: 780 }] },
        { texts: [{ text: 'third page 10.8888/no', x: 72, y: 780 }] },
      ],
    });
    const before = bytes.slice();
    const result = await readPdf(bytes, { pdfjs });
    expect(result).toMatchObject({
      ok: true,
      info: { title: '해안 퇴적물 이동', author: '김연구' },
      numPages: 3,
      doi: '10.1234/ceL.2025.001',
      textStatus: 'text',
    });
    if (!result.ok) return;
    expect(result.pages).toHaveLength(2);
    expect(result.pages[1]).toBe('References 10.9999/other');
    expect(result.doiCandidates.map((c) => c.doi)).toEqual(['10.1234/ceL.2025.001', '10.9999/other']);
    expect(bytes).toEqual(before);
  });

  it('DOI가 2쪽에만 있으면 2쪽에서, 조각이 나뉘어 띄어진 DOI도 잇는다', async () => {
    const onlySecond = await readPdf(
      buildPdf({ pages: [{ texts: body(780) }, { texts: [{ text: 'doi: 10.5555/p2.x', x: 72, y: 780 }] }] }),
      { pdfjs },
    );
    expect(onlySecond).toMatchObject({ ok: true, doi: '10.5555/p2.x' });
    const split = await readPdf(
      buildPdf({
        pages: [
          {
            texts: [{ text: 'DOI: 10.1234/', x: 72, y: 780 }, { text: 'abcd.2024.001', x: 137, y: 780 }, ...body(760)],
          },
        ],
      }),
      { pdfjs },
    );
    expect(split).toMatchObject({ ok: true, doi: '10.1234/abcd.2024.001' });
  });

  it('XMP의 prism:doi가 글의 DOI보다 먼저다', async () => {
    const result = await readPdf(
      buildPdf({
        xmp: '<prism:doi>10.7777/xmp.1</prism:doi>',
        pages: [{ texts: [{ text: 'DOI 10.1234/text', x: 72, y: 780 }, ...body(760)] }],
      }),
      { pdfjs },
    );
    expect(result).toMatchObject({ ok: true, doi: '10.7777/xmp.1' });
  });

  it('한글(Type0 + ToUnicode)을 읽고, 쪽이 하나여도 된다', async () => {
    const result = await readPdf(
      buildPdf({
        pages: [
          {
            texts: Array.from({ length: 4 }, (_, i) => ({
              text: '조선 후기 궁궐 의례의 공간 구성 연구',
              x: 72,
              y: 780 - i * 14,
              font: 'unicode' as const,
            })),
          },
        ],
      }),
      { pdfjs },
    );
    expect(result).toMatchObject({ ok: true, numPages: 1, textStatus: 'text' });
    if (result.ok) expect(result.pages[0]).toContain('조선 후기 궁궐 의례의 공간 구성 연구');
  });

  it('미리 정의된 CMap(UniKS-UCS2-H) 글꼴의 한글은 CMap 자원이 있어야 읽힌다', async () => {
    const pdf = () => buildPdf({ pages: [{ texts: [{ text: '한국고고학보', x: 72, y: 780, font: 'predefined' }] }] });
    const without = await readPdf(pdf(), { pdfjs });
    const withMaps = await readPdf(pdf(), { pdfjs, cMapUrl });
    expect(without.ok && without.pages[0]).toBe('');
    expect(withMaps.ok && withMaps.pages[0]).toBe('한국고고학보');
  });

  it('그림만 있는 쪽은 스캔본, 유니코드를 모르는 글자만 있으면 깨진 글자 층', async () => {
    expect(await readPdf(buildPdf({ pages: [{ image: true }, { image: true }] }), { pdfjs })).toMatchObject({
      ok: true,
      textStatus: 'scanned',
      doi: '',
    });
    const pua = await readPdf(
      buildPdf({
        pages: [
          {
            texts: Array.from({ length: 4 }, (_, i) => ({
              text: '깨진글자층',
              x: 72,
              y: 780 - i * 14,
              font: 'pua' as const,
            })),
          },
        ],
      }),
      { pdfjs },
    );
    expect(pua).toMatchObject({ ok: true, textStatus: 'garbled' });
    // 한국 PDF에 흔한 경우: Identity-H 글꼴에 ToUnicode가 없으면 pdf.js가 글자 코드를 제어 문자로 준다
    const raw = await readPdf(
      buildPdf({
        pages: [
          {
            texts: Array.from({ length: 4 }, (_, i) => ({
              text: '조선 후기 궁궐 의례의 공간 구성 연구',
              x: 72,
              y: 780 - i * 14,
              font: 'raw' as const,
            })),
          },
        ],
      }),
      { pdfjs, cMapUrl },
    );
    expect(raw).toMatchObject({ ok: true, textStatus: 'garbled', doi: '' });
  });

  it('암호가 걸린 문서는 묻지 않고 끝내고, 깨진 파일·빈 파일·상한을 넘는 파일은 이유를 돌려준다', async () => {
    const encrypted = buildPdf({ encrypted: true, pages: [{ texts: body(780) }] });
    expect(await readPdf(encrypted, { pdfjs, timeoutMs: 5000 })).toEqual({ ok: false, reason: 'encrypted' });
    expect(await readPdf(new TextEncoder().encode('not a pdf at all'), { pdfjs })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await readPdf(new Uint8Array(), { pdfjs })).toEqual({ ok: false, reason: 'empty' });
    const small = buildPdf({ pages: [{ texts: body(780) }] });
    expect(await readPdf(small, { pdfjs, maxBytes: small.byteLength - 1 })).toEqual({ ok: false, reason: 'too-large' });
    expect(await readPdf(small, { pdfjs, maxBytes: small.byteLength })).toMatchObject({ ok: true });
  });
});

describe('PDF 읽기 시간·취소(6.3)', () => {
  const hanging = () => {
    const calls = { destroyed: 0, params: [] as Record<string, unknown>[] };
    const fake: PdfJsLike = {
      getDocument(params) {
        calls.params.push(params);
        return {
          promise: new Promise(() => undefined),
          destroy: async () => {
            calls.destroyed++;
          },
        };
      },
    };
    return { fake, calls };
  };

  it('시간 상한을 넘으면 timeout으로 끝내고 문서를 닫는다', async () => {
    const { fake, calls } = hanging();
    expect(await readPdf(new Uint8Array([1]), { pdfjs: fake, timeoutMs: 20 })).toEqual({
      ok: false,
      reason: 'timeout',
    });
    expect(calls.destroyed).toBe(1);
  });

  it('취소하면 aborted로 끝내고, 이미 취소됐으면 열지 않는다', async () => {
    const { fake, calls } = hanging();
    const controller = new AbortController();
    const pending = readPdf(new Uint8Array([1]), { pdfjs: fake, timeoutMs: 5000 }, controller.signal);
    controller.abort();
    expect(await pending).toEqual({ ok: false, reason: 'aborted' });
    expect(calls.destroyed).toBe(1);
    expect(await readPdf(new Uint8Array([1]), { pdfjs: fake }, controller.signal)).toEqual({
      ok: false,
      reason: 'aborted',
    });
    expect(calls.params).toHaveLength(1);
  });

  it('열기 옵션: 복사본을 넘기고 XFA를 끄고, CMap 주소와 같이 쓰는 워커를 넘긴다', async () => {
    const { fake, calls } = hanging();
    const bytes = new Uint8Array([1, 2, 3]);
    const worker = { shared: true };
    await readPdf(bytes, { pdfjs: fake, timeoutMs: 5, cMapUrl: 'chrome-extension://x/pdfjs/cmaps/', worker });
    const params = calls.params[0] as Record<string, unknown>;
    expect(params.data).toEqual(bytes);
    expect(params.data).not.toBe(bytes);
    expect(params).toMatchObject({
      enableXfa: false,
      cMapUrl: 'chrome-extension://x/pdfjs/cmaps/',
      cMapPacked: true,
      worker,
    });
  });

  it('getDocument가 바로 던지면 error', async () => {
    const throwing: PdfJsLike = {
      getDocument() {
        throw new Error('boom');
      },
    };
    expect(await readPdf(new Uint8Array([1]), { pdfjs: throwing })).toEqual({ ok: false, reason: 'error' });
  });
});
