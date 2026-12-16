// @vitest-environment node
// 6.4(PLAN.md 12.3): 코드로 만든 PDF를 실제 pdf.js로 읽고 서지 결정 사슬에 넣는다. Crossref는 가짜 fetch, 모델은 실제 작업 정의와
// 래퍼(runLlmTask·createLlmClient)에 가짜 제공자를 넣는다(대조·다듬기·이미지 지원 규칙까지 함께 본다).
import { describe, expect, it } from 'vitest';
import * as pdfjsModule from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createLlmClient } from '../../src/core/llm/client';
import type { LlmProvider } from '../../src/core/llm/provider';
import { runLlmTask } from '../../src/core/llm/run-task';
import { LLM_TASKS } from '../../src/core/llm/tasks';
import { fetchCrossrefWork } from '../../src/core/net/crossref-fetch';
import { readPdf, type PdfJsLike } from '../../src/core/pdf/reader';
import { resolveBib, type ResolveDeps } from '../../src/core/pdf/resolve-bib';
import { buildPdf, type PdfText } from '../helpers/pdf-builder';
import { fakeProvider } from '../helpers/fake-llm';

const pdfjs = pdfjsModule as unknown as PdfJsLike;
const lines = (texts: string[], font?: PdfText['font']): PdfText[] =>
  texts.map((text, i) => ({ text, x: 72, y: 780 - i * 16, ...(font ? { font } : {}) }));
const FILLER = Array.from({ length: 4 }, () => 'Coastal sediment transport modelling and field data');

function crossrefFetch(byDoi: Record<string, unknown>) {
  const asked: string[] = [];
  const fetch = async (url: string) => {
    const doi = decodeURIComponent(url.split('/works/')[1] ?? '');
    asked.push(doi);
    const body = byDoi[doi];
    return body ? new Response(JSON.stringify({ message: body }), { status: 200 }) : new Response('', { status: 404 });
  };
  return { asked, crossref: (doi: string) => fetchCrossrefWork(doi, { fetch }) };
}

function model(providers: { builtin?: LlmProvider; external?: LlmProvider }): ResolveDeps['runTask'] {
  const client = createLlmClient({ providers });
  return (task, input) => runLlmTask(client, LLM_TASKS, { task, input });
}

describe('PDF 서지 결정 사슬(실제 pdf.js, 6.4)', () => {
  it('1쪽 DOI → Crossref, 제목이 PDF 글과 맞으면 모델을 부르지 않는다', async () => {
    const bytes = buildPdf({
      pages: [
        {
          texts: lines([
            'Sediment Transport on the',
            'West Coast of Korea',
            'DOI: 10.1234/jcs.2024.1',
            ...FILLER,
            'Cited: 10.9999/other.ref',
          ]),
        },
      ],
    });
    const read = await readPdf(bytes, { pdfjs });
    const { asked, crossref } = crossrefFetch({
      '10.1234/jcs.2024.1': {
        title: ['Sediment transport on the west coast of Korea'],
        author: [{ given: 'Gil-dong', family: 'Hong' }],
        'container-title': ['Journal of Coastal Studies'],
        issued: { 'date-parts': [[2024]] },
      },
    });
    const builtin = fakeProvider();
    const outcome = await resolveBib(read, {
      crossrefConsent: 'granted',
      crossref,
      runTask: model({ builtin }),
      renderFirstPage: async () => null,
    });
    expect(outcome).toMatchObject({
      status: 'resolved',
      source: 'crossref',
      checked: true,
      fields: { journalName: 'Journal of Coastal Studies', year: '2024', doi: '10.1234/jcs.2024.1' },
    });
    expect(asked).toEqual(['10.1234/jcs.2024.1']);
    expect(builtin.calls).toHaveLength(0);
  });

  it('DOI 없는 한글 PDF는 pdf-bib: 글에 있는 값만 남는다(지어낸 저자는 버린다)', async () => {
    const bytes = buildPdf({
      pages: [
        {
          texts: lines(
            [
              '한국고고학보 제120집',
              '백제 한성기 토기의 편년 연구',
              '김연구 이조사',
              '2021년 3월',
              ...Array(4).fill('본문 내용'),
            ],
            'unicode',
          ),
        },
      ],
    });
    const read = await readPdf(bytes, { pdfjs });
    const builtin = fakeProvider({
      replies: [
        JSON.stringify({
          title: '백제 한성기 토기의 편년 연구',
          authors: ['김연구', '박지어냄'],
          year: '2021',
          containerTitle: '한국고고학보',
        }),
      ],
    });
    const outcome = await resolveBib(read, {
      crossrefConsent: 'unknown',
      crossref: async () => ({ ok: false, reason: 'error' }),
      runTask: model({ builtin }),
      renderFirstPage: async () => null,
    });
    expect(outcome).toEqual({
      status: 'resolved',
      source: 'llm',
      via: 'text',
      checked: true,
      provider: 'chrome-builtin',
      fields: {
        titleMain: '백제 한성기 토기의 편년 연구',
        authors: ['김연구'],
        year: '2021',
        journalName: '한국고고학보',
      },
    });
    expect(builtin.calls[0]?.prompt).toContain('백제 한성기 토기의 편년 연구');
  });

  it('자간을 벌린 한글 표지(글자마다 조각)도 모델이 붙여 쓴 제목을 버리지 않는다', async () => {
    const title = '백제 한성기 토기의 편년 연구';
    const bytes = buildPdf({
      pages: [
        {
          texts: [
            ...[...title].map((ch, i) => ({ text: ch, x: 72 + i * 24, y: 780, font: 'unicode' as const, size: 14 })),
            ...lines(Array(4).fill('본문 내용 문장입니다 계속'), 'unicode').map((t) => ({ ...t, y: t.y - 80 })),
          ],
        },
      ],
    });
    const read = await readPdf(bytes, { pdfjs });
    expect(read.ok && read.pages[0]?.split('\n')[0]).toBe('백 제 한 성 기 토 기 의 편 년 연 구');
    const builtin = fakeProvider({ replies: [JSON.stringify({ title, authors: [] })] });
    expect(
      await resolveBib(read, {
        crossrefConsent: 'denied',
        crossref: async () => ({ ok: false, reason: 'error' }),
        runTask: model({ builtin }),
        renderFirstPage: async () => null,
      }),
    ).toMatchObject({ status: 'resolved', via: 'text', fields: { titleMain: title } });
  });

  it('스캔본은 내장 OCR 우선, 이미지 미지원 시 외부 모델 사용', async () => {
    const read = await readPdf(buildPdf({ pages: [{ image: true }, { image: true }] }), { pdfjs });
    expect(read).toMatchObject({ ok: true, textStatus: 'scanned' });
    const image = { mediaType: 'image/jpeg' as const, base64: '/9j/4AAQ' };
    const builtin = fakeProvider({ vision: true, replies: ['{"title":"가상 보고서 표지","authors":[]}'] });
    const base = {
      crossrefConsent: 'granted' as const,
      crossref: async () => ({ ok: false, reason: 'error' }) as const,
    };
    expect(
      await resolveBib(read, { ...base, runTask: model({ builtin }), renderFirstPage: async () => image }),
    ).toMatchObject({ status: 'resolved', via: 'ocr', checked: false, provider: 'chrome-builtin' });
    expect(builtin.calls[0]?.images).toEqual([image]);

    const external = fakeProvider({
      kind: 'external',
      vision: true,
      replies: [JSON.stringify({ title: '조선 후기 궁궐 의례의 공간 구성', authors: ['김연구'], year: '2019년' })],
    });
    const outcome = await resolveBib(read, {
      ...base,
      runTask: model({ builtin: fakeProvider({ vision: false }), external }),
      renderFirstPage: async () => image,
    });
    expect(outcome).toMatchObject({
      status: 'resolved',
      via: 'ocr',
      checked: false,
      provider: 'openai',
      fields: { titleMain: '조선 후기 궁궐 의례의 공간 구성', authors: ['김연구'], year: '2019' },
    });
    expect(external.calls[0]?.images).toEqual([image]);
  });

  it('ToUnicode 없는 한글(깨진 글자 층)도 OCR로 보낸다', async () => {
    const read = await readPdf(
      buildPdf({ pages: [{ texts: lines(Array(4).fill('조선 후기 궁궐 의례의 공간 구성 연구'), 'raw') }] }),
      { pdfjs },
    );
    expect(read).toMatchObject({ ok: true, textStatus: 'garbled' });
    const external = fakeProvider({
      kind: 'external',
      vision: true,
      replies: ['{"title":"조선 후기 궁궐 의례","authors":[]}'],
    });
    let rendered = 0;
    const outcome = await resolveBib(read, {
      crossrefConsent: 'granted',
      crossref: async () => ({ ok: false, reason: 'error' }),
      runTask: model({ external }),
      renderFirstPage: async () => {
        rendered++;
        return { mediaType: 'image/jpeg', base64: 'AAAA' };
      },
    });
    expect(rendered).toBe(1);
    expect(outcome).toMatchObject({ status: 'resolved', via: 'ocr' });
  });
});
