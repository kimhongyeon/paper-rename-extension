// LLM 작업: 메타 없는 페이지의 서지 추출(PLAN.md 11.6의 1, 5.3에서 평가용으로 정의, 5.4에서 화면과 자동 실행을 붙인다).
// 입력은 페이지 글 앞부분, 출력은 서지 칸. 출력은 늘 불신한다: 스키마 → 길이 상한 → 입력 글과 대조(grounding, 11.2).
// 대조는 지어낸 값을 막을 뿐 페이지에 적힌 주입 문구는 막지 못한다(11.2). 결과는 병합 최하위('llm')로만 쓴다.
import { z } from 'zod';
import { untrusted } from '../prompt';
import { defineTask } from './task';

/**
 * 프롬프트에 넣는 페이지 글의 최대 글자 수. 내장 모델의 창은 9216토큰(5.2 실험)이고 한국어는 대략 한 글자 0.6토큰이었다.
 * 시스템 프롬프트·JSON 스키마·출력 몫을 빼고 남는 만큼으로 잡았다.
 */
export const EXTRACT_BIB_MAX_CHARS = 6000;

const text = (max: number) => z.string().max(max);

export const ExtractBibInput = z.object({
  /** 페이지 글(본문 앞부분). 길면 앞에서 자른다 */
  text: z.string().min(1).max(50_000),
  /** 페이지 주소(참고용. 모델에 보이기만 한다) */
  url: z.string().max(2000).optional(),
});
export type ExtractBibInput = z.infer<typeof ExtractBibInput>;

export const ExtractBibOutput = z.object({
  title: text(500),
  subtitle: text(300).optional(),
  authors: z.array(text(120)).max(40),
  year: text(10).optional(),
  /** 학술지·총서 이름 */
  containerTitle: text(300).optional(),
  /** 발행 기관·출판사·학위 수여 기관 */
  publisher: text(300).optional(),
});
export type ExtractBibOutput = z.infer<typeof ExtractBibOutput>;

/** 후처리 결과: 대조를 통과한 칸만 남기고, 버린 칸 이름을 적는다(평가·화면이 본다) */
export type ExtractBibResult = ExtractBibOutput & { ungrounded: string[] };

const SYSTEM = [
  'You extract the bibliographic record of the main document shown on a web page (a paper, thesis, or report).',
  'Copy values exactly as they appear in the text; do not translate, romanize, or invent anything.',
  'title: the main title only. subtitle: the subtitle if the title has one. authors: personal or corporate authors of the main document, in order.',
  'year: the 4-digit publication year. containerTitle: the journal or series name. publisher: the publisher, issuing institution, or degree-granting university.',
  'Ignore navigation menus, related papers, reference lists, and comments. Leave a field empty ("" or []) when it is not in the text.',
].join(' ');

/** 대조용 정규화: 유니코드 호환 형태, 따옴표·줄표 통일, 공백 하나로, 로마자 소문자 */
export function groundingForm(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** 출력 칸을 정리하고 입력 글에 없는 값은 버린다. 남는 것이 없으면 null(쓸 수 없는 출력) */
export function groundExtraction(value: ExtractBibOutput, sourceText: string): ExtractBibResult | null {
  const haystack = groundingForm(sourceText);
  const grounded = (candidate: string) => candidate !== '' && haystack.includes(groundingForm(candidate));
  const ungrounded: string[] = [];
  const keep = (field: string, candidate: string | undefined) => {
    const cleaned = clean(candidate);
    if (cleaned === '') return '';
    if (grounded(cleaned)) return cleaned;
    ungrounded.push(field);
    return '';
  };
  const yearText = clean(value.year).match(/(?:1[5-9]|20)\d{2}/)?.[0] ?? '';
  const result: ExtractBibResult = {
    title: keep('title', value.title),
    authors: value.authors.map((author) => keep('authors', author)).filter(Boolean),
    ungrounded,
  };
  const subtitle = keep('subtitle', value.subtitle);
  const year = keep('year', yearText || value.year);
  const containerTitle = keep('containerTitle', value.containerTitle);
  const publisher = keep('publisher', value.publisher);
  if (subtitle) result.subtitle = subtitle;
  if (year) result.year = year;
  if (containerTitle) result.containerTitle = containerTitle;
  if (publisher) result.publisher = publisher;
  result.ungrounded = [...new Set(ungrounded)];
  return result.title || result.authors.length ? result : null;
}

export const extractBib = defineTask<ExtractBibInput, ExtractBibOutput>({
  name: 'extract-bib',
  input: ExtractBibInput,
  output: ExtractBibOutput,
  system: SYSTEM,
  buildPrompt: (input) =>
    [input.url ? `Page URL: ${input.url}` : '', 'Page text:', untrusted(input.text.slice(0, EXTRACT_BIB_MAX_CHARS))]
      .filter(Boolean)
      .join('\n'),
  postProcess: (value, input) => groundExtraction(value, input.text.slice(0, EXTRACT_BIB_MAX_CHARS)),
});
