// LLM 작업 두 개(PLAN.md 12.3, 6.4): PDF 서지 결정 사슬에서 DOI·Crossref로 서지를 얻지 못했을 때 쓴다.
// - pdf-bib: PDF 앞 두 쪽 글 → 서지. 출력은 메타 없는 페이지 추출(extract-bib)과 같은 칸이고, 같은 대조(grounding)·다듬기를 거친다.
// - ocr-bib: 스캔본·깨진 글자 층 PDF의 첫 쪽 그림 → 서지. 이미지를 지원하는 내장 모델을 먼저 쓴다. 대조할 글이 없어 지어낸 값을 거를 수 없으므로
//   결과는 "확인 안 됨"으로 보인다(사슬이 via 'ocr'로 표시하고, 6.5 미리보기에서 사용자가 본다).
import { z } from 'zod';
import { DOC_KINDS, type DocKind } from '../../model/doc-kind';
import { untrusted } from '../prompt';
import {
  EXTRACT_BIB_MAX_CHARS,
  ExtractBibOutput,
  groundExtraction,
  refineExtraction,
  refineSeries,
  type ExtractBibResult,
} from './extract-bib';
import { defineTask } from './task';

/**
 * 6.6: PDF 작업의 출력은 extract-bib 칸 + 자료 유형(type). 유형은 표지·학술지 근거가 뚜렷할 때만 교정하고
 * 목록 밖 값은 없는 것으로 본다(서지 전체를 버리지 않는다). extract-bib(5.4)의 출력은 바꾸지 않는다.
 */
export const PdfBibOutput = ExtractBibOutput.extend({
  type: z.enum(DOC_KINDS).optional().catch(undefined),
});
export type PdfBibOutput = z.infer<typeof PdfBibOutput>;
export type PdfBibResult = ExtractBibResult & { type?: DocKind };

const TYPE_RULE =
  'type: the kind of document: "article" (journal or conference paper), "thesis" (master\'s or doctoral thesis), "report" (research, survey, excavation, or technical report), "book" (book or book chapter), or "other". For an archaeological excavation report with only a site name as the title, keep that exact name. Preserve explicit excavation or trial trench details in the title or subtitle. Never add an excavation label to a general report.';

const withType = (result: ExtractBibResult | null, type: DocKind | undefined): PdfBibResult | null =>
  result ? (type ? { ...result, type } : result) : null;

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
  TYPE_RULE,
  'Never use a section heading as the document title. Ignore running headers, page numbers, copyright lines, abstracts, and reference lists. Leave a field empty ("" or []) when it is not in the text.',
].join(' ');

// 학위논문을 수정해 발표한 논문에는 첫 쪽 각주에 원 학위논문의 제목·학교·연도가 함께 적힌다.
// 모델 입력과 출력 대조 양쪽에서 그 인용만 제외한다. 학위논문 표지 자체는 보존한다.
function pdfSource(text: string) {
  // 주제어 뒤 본문에 있는 인용 문헌의 출판사·연도는 이 논문의 서지가 아니다.
  let pages = text
    .slice(0, EXTRACT_BIB_MAX_CHARS)
    .replace(/^(?:주제어|핵심어)\s*[:：][^\n]*\s+(?:Ⅰ|I|1)\.\s*(?:머리말|서론|들어가며)[\s\S]*/m, '');
  // PDF.js가 표제·저자를 목차 앞뒤에 나눠 놓기도 한다. 목차와 본문 양쪽에
  // 같은 도입부가 있으면 그 사이의 표제는 살리고 두 번째 도입부부터 제외한다.
  const intro = /^Ⅰ\.[ \t]*(?:머리말|서론|들어가며)[ \t]*$/gm;
  const first = intro.exec(pages);
  const second = first && intro.exec(pages);
  if (second && first[0].trim() === second[0].trim()) pages = pages.slice(0, second.index);
  // 본문보다 먼저 추출된 각주 속 참고문헌도 저자·연도·학술지의 근거가 아니다.
  pages = pages.replace(/^[ \t]*\d{1,3}\)[ \t]*[^\n]{1,100},[ \t]*(?:1[5-9]|20)\d{2},[ \t]*[『「][^\n]*/gm, '');
  const withoutThesis = pages.replace(
    /^[ \t]*[*＊]+[ \t]*(?:이|본)\s*(?:논문|글|연구)[은는]?\s*[^*＊]{0,80}?학위\s*논문[^*＊]{0,400}?(?:수정|보완|재구성)[^.\n]{0,60}다\./gm,
    '',
  );
  // 소속·지원 각주를 발행기관·발행연도로, 연속된 목차를 부제로 오인하지 않게 한다.
  const source = withoutThesis
    .replace(
      /^Ⅰ\.[ \t]*(?:머리말|서론|들어가며)[ \t]*\r?\nⅡ\.[^\n]*(?:\r?\n(?:\(\d{1,2}\)|[Ⅲ-Ⅻ]\.)[^\n]*)*\r?\n[Ⅲ-Ⅻ]\.[ \t]*(?:맺음말|결론|나가며)[ \t]*$/gm,
      '',
    )
    .replace(/^[ \t]*[*＊]+[ \t]*(?:이|본)\s*(?:논문|글|연구)[은는]\s*[^*＊.]{1,160}지원[^*＊.]{0,80}다\./gm, '')
    .replace(
      /^[ \t]*[*＊]+[ \t]*(?:(?:주저자|제1저자|교신저자)[, :：].*|.{1,100}[ \t](?:연구원|선임연구원|교수|강사|학예연구사)[ \t]*)$/gm,
      '',
    )
    .replace(/^Ⅰ\.[ \t]+(?=[^\n]*[가-힣])[^\n]*\r?\nⅡ\.[ \t]+[^\n]*(?:\r?\n[Ⅲ-Ⅻ]\.[ \t]+[^\n]*)*/gm, '');
  // 목차 앞에 띄어 쓴 성명과 소속, 뒤에 국·영문 제목이 따로 나온 경우에만
  // 모델에 보여 줄 순서를 복원한다. 대조에는 원래 순서의 글을 사용한다.
  const byline =
    second &&
    source.match(
      /^([가-힣](?: [가-힣]){2,3}) ([가-힣]{2,40}(?:과|부|원|관|학교))\r?\n\s*\r?\n([^\n]{1,150})\r?\n([A-Za-z][^\n]{1,200})(?:\r?\n((?:\d{1,4}[ \t]*)?(?:제[ \t]*)?(?:[일이삼사오육칠팔구십백천]+|\d{1,4})[ \t]*호))?\s*$/,
    );
  const prompt = byline ? [byline[3], byline[4], byline[1], byline[2]].join('\n') : source;
  return { source, prompt, byline, adapted: pages !== withoutThesis };
}

// 글 전체와 대조하면 본문·목차의 번호 붙은 소제목도 통과한다.
// 표지에 같은 제목이 따로 있거나 첫 줄부터 번호가 붙은 제목인 경우는 보존한다.
function onlySectionHeading(title: string, text: string): boolean {
  const compact = (s: string) => s.normalize('NFKC').replace(/\s/g, '');
  const number = /^(?:[Ⅰ-Ⅻ]+|[IVX]+|\d{1,2})[.．、)]\s*|^제\s*\d{1,2}\s*[장절]\s*/;
  const key = compact(title.trim().replace(number, ''));
  if (!/[가-힣]/.test(key)) return false;
  let matched = false;
  const lines = text.trim().split('\n');
  for (const [index, line] of lines.entries()) {
    const heading = line.trim().replace(number, '');
    if (index > 0 && heading !== line.trim() && compact(heading) === key) matched = true;
    else if (compact(line).includes(key)) return false;
  }
  return matched;
}

// 표지의 독립된 학위 표제와 학교를 함께 본다. 본문에 인용된 학위논문은 제외한다.
function hasThesisCover(source: string) {
  const lines = source
    .normalize('NFKC')
    .split('\n')
    .map((line) => line.replace(/\s/g, ''));
  return (
    lines.some((line) =>
      /^(?:\d{4}년)?[가-힣一-龥]{0,12}(?:석사|박사|碩士|博士)(?:학위|學位)?(?:논문|論文)$/.test(line),
    ) && lines.some((line) => /^.{1,60}(?:대학교|大學校|대학원|大學院)/.test(line))
  );
}

// 기존 PDF 규칙대로 수여 기관은 대학원까지 보존한다. 띄어 쓴 한자 학과명도 제거한다.
function thesisInstitution(value: string) {
  const school =
    value.match(/^(.+?(?:대\s*학\s*원|大\s*學\s*院))/) ?? value.match(/^(.+?(?:대\s*학\s*교|大\s*學\s*校))/);
  if (!school) return value;
  const rest = value.slice(school[0].length).replace(/\s/g, '');
  return /학과|학부|전공|學科|學部|專攻/.test(rest) ? school[0] : value;
}

export const pdfBib = defineTask<PdfBibInput, PdfBibOutput>({
  name: 'pdf-bib',
  input: PdfBibInput,
  output: PdfBibOutput,
  system: PDF_SYSTEM,
  buildPrompt: (input) => ['PDF text (first pages):', untrusted(pdfSource(input.text).prompt)].join('\n'),
  postProcess: (value, input) => {
    const { source, byline, adapted } = pdfSource(input.text);
    // 목차 뒤의 초록 표제가 제목·부제로 붙기도 한다. 떼고 남은 글도 원문과 대조한다.
    const heading = /\s*【\s*(?:국문|영문)?\s*초록\s*】\s*$/;
    const candidate = {
      ...value,
      title: value.title.replace(heading, ''),
      ...(value.subtitle ? { subtitle: value.subtitle.replace(heading, '') } : {}),
    };
    if (onlySectionHeading(candidate.title, input.text)) return null;
    let type = adapted && value.type === 'thesis' ? undefined : value.type;
    if (!adapted && hasThesisCover(source)) type = 'thesis';
    // 발행 호수가 찍힌 쪽머리, 목차, 한영 표제와 서명이 모두 확인된 경우.
    else if (byline?.[5] && candidate.title.trim() === byline[3]) type = 'article';
    const grounded = groundExtraction(candidate, source, {
      ignoreSpaces: true,
      ...(type ? { report: type === 'report' } : {}),
    });
    if (!grounded) return null;
    if (type === 'thesis' && grounded.publisher) {
      grounded.publisher = thesisInstitution(grounded.publisher);
      if (grounded.containerTitle) {
        const school = thesisInstitution(grounded.containerTitle).replace(/\s/g, '');
        if (
          grounded.publisher === grounded.containerTitle ||
          (/(?:대학교|大學校|대학원|大學院)$/.test(school) && grounded.publisher.replace(/\s/g, '').startsWith(school))
        )
          delete grounded.containerTitle;
      }
    }
    // 반복된 목차, 소속 앞의 성명과 국·영문 제목이 함께 있는 한 명의 서명이다.
    // 실제 표제와 일치할 때만 누락된 저자를 보완하고 소속을 발행처로 쓰지 않는다.
    if (byline?.[1] && grounded.title === byline[3]) {
      if (!grounded.authors.length) grounded.authors = [byline[1]];
      if (grounded.publisher === byline[2]) delete grounded.publisher;
    }
    if (grounded.year && !/^\d{4}$/.test(grounded.year)) delete grounded.year;
    if (/[가-힣]/.test(grounded.title)) {
      grounded.title = grounded.title.replace(/\s*[*＊]+$/, '');
      if (grounded.subtitle) grounded.subtitle = grounded.subtitle.replace(/\s*[*＊]+$/, '');
      // 논문 제목 전체가 학술지에도 복제되면 공통 정리 단계에서 실제 제목이 사라진다.
      const compact = (s: string) => s.normalize('NFKC').replace(/[\s*-]/g, '');
      if (grounded.subtitle && grounded.authors.length) {
        const byline = compact(grounded.subtitle)
          .replace(/^\d+\)/, '')
          .replace(/[·・,]/g, '');
        if (byline === compact(grounded.authors.join(''))) delete grounded.subtitle;
      }
      if (grounded.containerTitle && type === 'article') {
        const journal = compact(grounded.containerTitle);
        if (
          /^【?(?:국문|영문)?초록】?$/.test(journal) ||
          journal === compact(grounded.title) ||
          journal === compact(grounded.title + (grounded.subtitle ?? ''))
        ) {
          delete grounded.containerTitle;
        }
      }
      grounded.authors = grounded.authors.map((author) => {
        const name = author.replace(/\s*[*＊]+$/, '');
        return /^[가-힣](?: [가-힣]){1,3}$/.test(name) ? name.replaceAll(' ', '') : name;
      });
    }
    return withType(refineExtraction(grounded), type);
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
  'For a report, copy the series line above the title into containerTitle. The institution at the bottom is the publisher. Leave authors empty unless explicitly credited as authors or editors.',
  'Copy values exactly as printed; do not translate, romanize, or invent anything.',
  'title: the main title only. subtitle: the subtitle if the title has one. authors: personal or corporate authors, in order, without affiliations or marks.',
  'year: the 4-digit publication year. containerTitle: the journal or series name. publisher: the publisher, issuing institution, or degree-granting university.',
  TYPE_RULE,
  'Leave a field empty ("" or []) when it is not printed on the page.',
].join(' ');

const clean = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

/** OCR 결과 정리: 대조할 글이 없으므로 칸을 정리하고 연도 모양만 본 뒤 다듬기(extract-bib의 refine)를 거친다 */
export function cleanOcr(value: PdfBibOutput): PdfBibResult | null {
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
  // OCR에는 원문 줄이 없어 모델이 읽은 보고서 총서 칸만 정리한다.
  if (value.type === 'report' && containerTitle) refineSeries(result, [containerTitle], true);
  return withType(result.title || result.authors.length ? refineExtraction(result) : null, value.type);
}

export const ocrBib = defineTask<OcrBibInput, PdfBibOutput>({
  name: 'ocr-bib',
  input: OcrBibInput,
  output: PdfBibOutput,
  system: OCR_SYSTEM,
  builtinConstraint: () => ExtractBibOutput.required().extend({ type: z.enum(DOC_KINDS) }),
  buildPrompt: () =>
    'Read the attached page from top to bottom. Include the top line as containerTitle if it is a numbered series. Copy the main title and year. For reports, credit the bottom institution as publisher only. Return empty authors unless a byline is present.',
  images: (input) => [{ mediaType: input.image.mediaType, base64: input.image.base64 }],
  postProcess: (value) => cleanOcr(value),
});
