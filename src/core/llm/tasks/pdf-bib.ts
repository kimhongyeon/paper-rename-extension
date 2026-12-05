// LLM 작업 두 개(PLAN.md 12.3, 6.4): PDF 서지 결정 사슬에서 DOI·Crossref로 서지를 얻지 못했을 때 쓴다.
// - pdf-bib: PDF 앞 두 쪽 글 → 서지. 출력은 메타 없는 페이지 추출(extract-bib)과 같은 칸이고, 같은 대조(grounding)·다듬기를 거친다.
// - ocr-bib: 스캔본·깨진 글자 층 PDF의 첫 쪽 그림 → 서지. 외부 모델만 쓴다(12.3). 대조할 글이 없어 지어낸 값을 거를 수 없으므로
//   결과는 "확인 안 됨"으로 보인다(사슬이 via 'ocr'로 표시하고, 6.5 미리보기에서 사용자가 본다).
import { z } from 'zod';
import { untrusted } from '../prompt';
import {
  EXTRACT_BIB_MAX_CHARS,
  ExtractBibOutput,
  groundExtraction,
  refineExtraction,
  type ExtractBibResult,
} from './extract-bib';
import { defineTask } from './task';

export const PdfBibInput = z.object({
  /** 앞 두 쪽 글(줄 바꿈 유지). 길면 앞에서 자른다 */
  text: z.string().min(1).max(50_000),
});
export type PdfBibInput = z.infer<typeof PdfBibInput>;

const PDF_SYSTEM = [
  'You extract the bibliographic record of a document from the text of the first pages of its PDF (a journal article, thesis, or report).',
  'Copy values exactly as they appear in the text; do not translate, romanize, or invent anything.',
  'title: the main title only. subtitle: the subtitle if the title has one. authors: personal or corporate authors of the document, in order, without affiliations or marks.',
  'year: the 4-digit publication year. containerTitle: the journal or series name. publisher: the publisher, issuing institution, or degree-granting university.',
  'Ignore running headers, page numbers, copyright lines, abstracts, and reference lists. Leave a field empty ("" or []) when it is not in the text.',
].join(' ');

export const pdfBib = defineTask<PdfBibInput, ExtractBibOutput>({
  name: 'pdf-bib',
  input: PdfBibInput,
  output: ExtractBibOutput,
  system: PDF_SYSTEM,
  buildPrompt: (input) => ['PDF text (first pages):', untrusted(input.text.slice(0, EXTRACT_BIB_MAX_CHARS))].join('\n'),
  postProcess: (value, input) => {
    const grounded = groundExtraction(value, input.text.slice(0, EXTRACT_BIB_MAX_CHARS), { ignoreSpaces: true });
    return grounded ? refineExtraction(grounded) : null;
  },
});

/** 첫 쪽 그림의 base64 상한(글자 수). 긴 변 1600px JPEG는 수백 KB다. 메시지 관문도 이 작업에만 이만큼 받는다 */
export const OCR_IMAGE_MAX_CHARS = 4_000_000;

export const OcrBibInput = z.object({
  image: z.object({
    mediaType: z.enum(['image/jpeg', 'image/png']),
    base64: z
      .string()
      .min(1)
      .max(OCR_IMAGE_MAX_CHARS)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
});
export type OcrBibInput = z.infer<typeof OcrBibInput>;

const OCR_SYSTEM = [
  'The image is the first page of a scanned PDF (a journal article, thesis, or report).',
  'Read the bibliographic record printed on the page.',
  'Copy values exactly as printed; do not translate, romanize, or invent anything.',
  'title: the main title only. subtitle: the subtitle if the title has one. authors: personal or corporate authors, in order, without affiliations or marks.',
  'year: the 4-digit publication year. containerTitle: the journal or series name. publisher: the publisher, issuing institution, or degree-granting university.',
  'Leave a field empty ("" or []) when it is not printed on the page.',
].join(' ');

const clean = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

/** OCR 결과 정리: 대조할 글이 없으므로 칸을 정리하고 연도 모양만 본 뒤 다듬기(extract-bib의 refine)를 거친다 */
export function cleanOcr(value: ExtractBibOutput): ExtractBibResult | null {
  const result: ExtractBibResult = {
    title: clean(value.title),
    authors: value.authors.map(clean).filter(Boolean),
    ungrounded: [],
  };
  const subtitle = clean(value.subtitle);
  const year = clean(value.year).match(/(?:1[5-9]|20)\d{2}/)?.[0];
  const containerTitle = clean(value.containerTitle);
  const publisher = clean(value.publisher);
  if (subtitle) result.subtitle = subtitle;
  if (year) result.year = year;
  if (containerTitle) result.containerTitle = containerTitle;
  if (publisher) result.publisher = publisher;
  return result.title || result.authors.length ? refineExtraction(result) : null;
}

export const ocrBib = defineTask<OcrBibInput, ExtractBibOutput>({
  name: 'ocr-bib',
  input: OcrBibInput,
  output: ExtractBibOutput,
  system: OCR_SYSTEM,
  provider: 'external',
  buildPrompt: () => 'Read the bibliographic record from the attached page image.',
  images: (input) => [{ mediaType: input.image.mediaType, base64: input.image.base64 }],
  postProcess: (value) => cleanOcr(value),
});
