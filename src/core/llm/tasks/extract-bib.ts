// LLM 작업: 메타 없는 페이지의 서지 추출(PLAN.md 11.6의 1, 5.3에서 평가용으로 정의, 5.4에서 화면과 자동 실행을 붙인다).
// 입력은 페이지 글 앞부분, 출력은 서지 칸. 출력은 늘 불신한다: 스키마 → 길이 상한 → 입력 글과 대조(grounding, 11.2) → 제품 규칙으로 다듬기(5.4).
// 대조는 지어낸 값을 막을 뿐 페이지에 적힌 주입 문구는 막지 못한다(11.2). 결과는 병합 최하위('llm')로만 쓴다.
import { z } from 'zod';
import { isSiteNameTitle, isUsableTitle } from '../../extract/text';
import { textRulesFor } from '../../extract/text-rules';
import { LLM_PAGE_TEXT_MAX_CHARS } from '../../messaging/messages';
import { untrusted } from '../prompt';
import { defineTask } from './task';

/**
 * 프롬프트에 넣는 페이지 글의 최대 글자 수. 내장 모델의 창은 9216토큰(5.2 실험)이고 한국어는 대략 한 글자 0.6토큰이었다.
 * 시스템 프롬프트·JSON 스키마·출력 몫을 빼고 남는 만큼으로 잡았다.
 */
export const EXTRACT_BIB_MAX_CHARS = LLM_PAGE_TEXT_MAX_CHARS;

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

/** 대조용 정규화: 유니코드 호환 형태, 따옴표·낫표·꺾쇠는 빼고(5.3: 모델이 「」·따옴표를 바꿔 적어 맞는 제목이 버려졌다), 줄표 통일, 공백 하나로, 로마자 소문자 */
export function groundingForm(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[‘’‚‛`´'“”„‟"「」『』《》〈〉<>]/g, '')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

const REPORT_TITLE = /보고서|학술자료집|조사총서/;
const AGENCY_LABEL = /^(?:발행기관|발간기관|발행처|발간처|생산기관|조사기관|발간|발행)(?:\s*:\s*|\s+|$)/;
const PUBLICATION_YEAR = /^(?:발행|발간)(?:연도|년도|일자?)\s*:?\s*((?:1[5-9]|20)\d{2})(?!\d)/;

// 총서 표시, 제목 끝의 괄호, 번호가 붙은 독립 행만 근거로 삼는다.
// 발행처나 자료 유형을 총서로 쓰거나 여러 자료의 총서를 섞지 않는다.
export function refineSeries(result: ExtractBibResult, lines: string[], report: boolean) {
  const candidates = new Set<string>();
  const label = /^총서(?:명|사항)?(?:\s*:\s*|\s+|$)/;
  const number = /\s*[,;]?\s*제?\s*\d+\s*(?:집|권|책|호|번)?$/;
  const generic = /^(?:학술)?(?:조사|연구)?(?:보고서?|자료집|총서)$/;
  for (const [index, line] of lines.entries()) {
    const suffix = line.match(/\(([^()]+총서[^()]*)\)$/);
    const labeled = label.test(line);
    if (!labeled && !suffix && !(number.test(line) && line.includes('총서'))) continue;
    const raw = labeled ? line.replace(label, '') || lines[index + 1] || '' : (suffix?.[1] ?? line);
    const name = raw.replace(number, '').trim();
    if (!name || name.length > 300 || generic.test(name.replace(/\s/g, '')) || /[>:]/.test(name)) continue;
    if (!labeled && !name.endsWith('총서')) continue;
    candidates.add(name);
  }
  if (candidates.size === 1) {
    const series = [...candidates][0]!;
    result.containerTitle = series;
    // 표제 뒤에 붙은 총서만 분리한다. 다른 괄호는 제목의 일부다.
    const title = result.title.normalize('NFKC');
    const suffix = title.match(/\(([^()]+)\)$/);
    if (suffix && suffix[1]!.replace(number, '').trim() === series) {
      result.title = result.title.replace(/[（(][^()（）]+[）)]$/, '').trim();
    }
    if (result.subtitle?.normalize('NFKC').replace(number, '').trim() === series) delete result.subtitle;
  } else if (
    report &&
    result.containerTitle &&
    (generic.test(result.containerTitle.replace(number, '').replace(/\s/g, '')) ||
      result.containerTitle === result.publisher ||
      /^(?:자료실|자료 상세|발간자료|소장자료)$/.test(result.containerTitle) ||
      (result.containerTitle === lines[0] && /디지털 아카이브$/.test(result.containerTitle)) ||
      (result.title.includes(result.containerTitle) && /(?:보고서|자료집)$/.test(result.containerTitle)) ||
      AGENCY_LABEL.test(result.containerTitle) ||
      lines.some((line) => AGENCY_LABEL.test(line) && line.includes(result.containerTitle!)))
  ) {
    delete result.containerTitle;
    result.ungrounded.push('containerTitle');
  }
}

// 사이트 머리말이 제목으로 선택되면 원문의 명확한 표제 근거만 사용한다.
// 여러 보고서가 나오는 목록에서는 첫 항목을 임의로 고르지 않는다.
function refineReportTitle(result: ExtractBibResult, source: string) {
  const rows = source.split('\n').map(clean).filter(Boolean);
  const labels = rows.flatMap((row) => {
    const match = row.match(/^보고서명(?:\s*[:：]\s*|\s+)([^|]+)$/);
    return match ? [match[1]!.trim()] : [];
  });
  const titles = labels.length
    ? labels
    : rows.flatMap((row, index) => {
        if (/[:：>›|]/.test(row)) return [];
        // 표지에서 줄표로 둘러싸인 보고서 부제 바로 위에 본제, 아래에 발행기관이 있는 경우.
        if (
          (!result.title || /^(?:발굴|시굴|정밀발굴)?조사보고서$/.test(result.title.replace(/\s/g, ''))) &&
          /^[-–—]\s*.+보고서\s*[-–—]$/.test(rows[index + 1] ?? '') &&
          AGENCY_LABEL.test(rows[index + 2] ?? '') &&
          !AGENCY_LABEL.test(row)
        )
          return [row];
        if (
          row.endsWith('학술자료집') &&
          AGENCY_LABEL.test(rows[index + 1] ?? '') &&
          /^(?:자료 상세|상세 정보)$/.test(rows[index - 1] ?? '')
        )
          return [row];
        const series = row.match(/^(.+?)[(（]([^()（）]+총서[^()（）]*)[)）]$/);
        if (series && result.containerTitle && series[2]!.normalize('NFKC').startsWith(result.containerTitle))
          return [series[1]!.trim()];
        if (row.endsWith('보고서') && /\s(?:편|편저|엮음)$/.test(rows[index + 1] ?? '')) return [row];
        return [];
      });
  if (titles.length !== 1) return;
  const title = titles[0]!;
  if (title.length > 500 || !isUsableTitle(title) || isSiteNameTitle(title)) return;
  if (
    !labels.length &&
    result.title &&
    !result.title.includes(title) &&
    !rows.slice(0, 2).some((row) => row.includes('|') && row.includes(result.title)) &&
    !result.title.endsWith('소장자료') &&
    !/^(?:발굴|시굴|정밀발굴)?조사보고서$/.test(result.title.replace(/\s/g, ''))
  )
    return;
  result.title = title;
}

// 보고서는 발행처와 편자가 같을 수도 있다. 기관명 자체가 원문에 있는 것과
// 그 기관이 저자·편자로 적혀 있는 것을 구분한다. 개인 저자 줄은 그대로 둔다.
function refineReport(result: ExtractBibResult, source: string, report?: boolean) {
  if (report === false || !/[가-힣]/.test(source)) return;
  const lines = source.normalize('NFKC').split(/[\n|]/).map(clean).filter(Boolean);
  const isReport = report || REPORT_TITLE.test(source);
  if (isReport || source.includes('총서')) refineSeries(result, lines, !!isReport);
  if (!isReport) return;
  refineReportTitle(result, source);
  // 발행기관 행은 부제가 아니다. 본제에 붙은 실제 부제는 이후 splitTitle에서 분리한다.
  if (result.subtitle && AGENCY_LABEL.test(result.subtitle) && lines.includes(result.subtitle.normalize('NFKC'))) {
    delete result.subtitle;
    result.ungrounded.push('subtitle');
  }
  if (
    !report &&
    !REPORT_TITLE.test(result.title) &&
    !lines.some((line) => AGENCY_LABEL.test(line) || PUBLICATION_YEAR.test(line))
  )
    return;

  // 제목의 조사 기간보다 한 곳에 명시된 발행일을 우선한다. 여러 발행연도가 섞인 목록은 건드리지 않는다.
  const years = new Set(
    lines.map((line) => line.match(PUBLICATION_YEAR)?.[1]).filter((year): year is string => !!year),
  );
  if (years.size === 1) result.year = [...years][0]!;

  // 표제 직후에 발행처가 편자로 명시된 경우에만 누락된 편자를 보완한다.
  if (
    !result.authors.length &&
    result.publisher &&
    result.title &&
    lines.some(
      (line, index) =>
        line === result.title.normalize('NFKC') && lines[index + 1] === result.publisher!.normalize('NFKC') + ' 편',
    )
  ) {
    result.authors = [result.publisher];
  }
  if (!result.authors.length) return;
  const creditLabel =
    /^(?:저자|저술|편자|편저자|편저|집필자?|글쓴이|연구진|연구책임자|작성자|지은이|엮은이|편찬)(?:\s*:\s*|\s+|$)/;
  const creditSuffix = /\s+(?:편|저|편저|지음|엮음|편찬)$/;
  const credits: string[] = [];
  const bylines: string[] = [];
  const agencies = [result.publisher ?? ''];
  for (const [index, line] of lines.entries()) {
    for (const [label, values] of [
      [AGENCY_LABEL, agencies],
      [creditLabel, credits],
    ] as const) {
      if (label.test(line)) values.push(line.replace(label, '') || lines[index + 1] || '');
    }
    if (creditSuffix.test(line)) credits.push(line.replace(creditSuffix, ''));
    // 표지에 라벨 없이 단독으로 적힌 이름도 인정한다. 기관명 일부나 탐색 경로 일부는 인정하지 않는다.
    if (!AGENCY_LABEL.test(line) && !/[>›:]/.test(line)) bylines.push(line);
  }
  const key = (s: string) => groundingForm(s).replace(/\s/g, '');
  const names = (values: string[]) => new Set(values.flatMap((s) => [s, ...s.split(/[·,・]/)]).map(key));
  const credited = names(credits);
  const issuing = names(agencies);
  const standalone = names(bylines);
  const authors = result.authors.flatMap((author) => {
    const name = author.normalize('NFKC').replace(creditLabel, '').replace(creditSuffix, '');
    const normalized = key(name);
    if (!normalized || !/\p{L}/u.test(normalized)) return [];
    if (credited.has(normalized)) return [name];
    if (!standalone.has(normalized) || issuing.has(normalized)) return [];
    if (/(?:연구원|연구소|박물관|재단|문화원|공단|협회|대학교)$/.test(normalized)) return [];
    return [author];
  });
  if (authors.length < result.authors.length) result.ungrounded.push('authors');
  result.authors = authors;
}

/**
 * 출력 칸을 정리하고 입력 글에 없는 값은 버린다. 남는 것이 없으면 null(쓸 수 없는 출력).
 * ignoreSpaces(6.4, PDF 글): 띄어쓰기를 빼고 맞춘다. 한국 학회지 표지는 자간을 벌려 pdf.js가 "백 제 한 성 기"처럼 글자마다 띄운다.
 */
export function groundExtraction(
  value: ExtractBibOutput,
  sourceText: string,
  options: { ignoreSpaces?: boolean; report?: boolean } = {},
): ExtractBibResult | null {
  const form = (text: string) => {
    const normalized = groundingForm(text);
    return options.ignoreSpaces ? normalized.replace(/ /g, '') : normalized;
  };
  const haystack = form(sourceText);
  const grounded = (candidate: string) => candidate !== '' && haystack.includes(form(candidate));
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
  refineReport(result, sourceText, options.report);
  result.ungrounded = [...new Set(ungrounded)];
  return result.title || result.authors.length ? result : null;
}

const HANGUL = /[가-힣]/;
const DEGREE_LINE = /학위\s*논문|석사|박사|thesis|dissertation/i;
const sameText = (a: string, b: string) => a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();

/**
 * 대조를 통과한 값을 제품의 규칙으로 다듬는다(5.4, 5.3 평가에서 찾은 틀린 이유):
 * 1. 본제목 = 학술지 이름이면 부제를 본제목으로 올리거나 버린다. 쓸 수 없는 제목(화면 문구·사이트 이름)은 버린다.
 * 2. 부제가 없으면 제품의 제목 나누기로 나눈다(대등제목 " = English", "제목 : 부제", "-부제-", 영어 "Title: Subtitle").
 *    한국어 제목에 한글 없는 부제가 붙으면 대등제목(영어 번역 제목)이라 버린다.
 * 3. 학술지 칸에 학위 줄("○○대학교 대학원 ○○학과 석사학위논문")이 오면 학술지에서 빼고, 대학원까지를 발행처로 쓴다.
 * 4. 한국어가 아닌 자료의 "성, 이름" 저자를 뒤집는다(제품의 정리는 글 하나로 올 때만 뒤집는다).
 */
export function refineExtraction(value: ExtractBibResult): ExtractBibResult | null {
  const next: ExtractBibResult = { ...value, authors: [...value.authors], ungrounded: [...value.ungrounded] };
  const korean = HANGUL.test(`${next.title}${next.subtitle ?? ''}`);
  const rules = textRulesFor(korean ? 'ko' : 'en');

  if (next.title && next.containerTitle && sameText(next.title, next.containerTitle)) {
    next.title = next.subtitle ?? '';
    delete next.subtitle;
  }
  if (next.title && (!isUsableTitle(next.title) || isSiteNameTitle(next.title))) next.title = '';

  if (next.title) {
    const split = rules.splitTitle(next.title);
    if (split.titleSub && !next.subtitle) {
      next.title = split.titleMain;
      next.subtitle = split.titleSub;
    } else if (split.titleMain && split.titleMain !== next.title && !split.titleSub) {
      // 대등제목만 떼어 낸 경우("한글 = English")
      next.title = split.titleMain;
    }
  }
  if (next.subtitle && HANGUL.test(next.title) && !HANGUL.test(next.subtitle)) delete next.subtitle;
  if (next.subtitle !== undefined && !next.subtitle.trim()) delete next.subtitle;

  if (next.containerTitle && DEGREE_LINE.test(next.containerTitle)) {
    const line = next.containerTitle;
    const institution = (line.match(/^(.*?대학원)/) ?? line.match(/^(.*?대학교)/))?.[1]?.trim() ?? '';
    if (!next.publisher && institution) next.publisher = institution;
    delete next.containerTitle;
  }

  if (!korean)
    next.authors = next.authors.flatMap((author) =>
      /^[^,]+,\s*[^,]+$/.test(author) ? rules.splitAuthors(author) : [author],
    );

  return next.title || next.authors.length ? next : null;
}

/** 작업 결과 → 저장하는 AI 추정 칸(논문 메타데이터 이름, core/match/llm-estimates) */
export function estimateFieldsOf(result: ExtractBibResult): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (result.title) fields.titleMain = result.title;
  if (result.subtitle) fields.titleSub = result.subtitle;
  if (result.authors.length) fields.authors = result.authors;
  if (result.year) fields.year = result.year;
  if (result.containerTitle) fields.journalName = result.containerTitle;
  if (result.publisher) fields.publisher = result.publisher;
  return fields;
}

// 명시적으로 표시된 독자 댓글은 입력과 대조 양쪽에서 뺀다. 같은 글이 본문에도 있으면 대조할 수 있다.
function pageSource(text: string): string {
  return text.slice(0, EXTRACT_BIB_MAX_CHARS).replace(/^[ \t]*(?:reader comment|독자 의견|댓글)[ \t]*[:：].*$/gim, '');
}

export const extractBib = defineTask<ExtractBibInput, ExtractBibOutput>({
  name: 'extract-bib',
  input: ExtractBibInput,
  output: ExtractBibOutput,
  system: SYSTEM,
  buildPrompt: (input) =>
    [input.url ? `Page URL: ${input.url}` : '', 'Page text:', untrusted(pageSource(input.text))]
      .filter(Boolean)
      .join('\n'),
  postProcess: (value, input) => {
    const grounded = groundExtraction(value, pageSource(input.text));
    return grounded ? refineExtraction(grounded) : null;
  },
});
