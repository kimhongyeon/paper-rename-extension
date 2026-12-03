// 사이트 어댑터의 선언형 필드 규칙 읽기 (PLAN.md 10.3, 4.6). fields의 칸마다 앞의 규칙부터 값을 찾는다.
// 값은 legacy 논문 메타데이터 모양(PaperFields)으로 내고, 글자 규칙(제목·저자 나누기, 이름 정리)은 페이지 언어의 규칙을 쓴다.
// 'site-adapter' 출처로 들어간다(순위 80, citation_*보다 높다): 사이트가 화면에 확실히 보여 주는 칸에만 쓴다.
// 휴리스틱 제목 후보는 fields가 아니라 titleHints다(순위 30).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import type { AdapterField, SiteAdapter } from '../../sites/adapter';
import { buildAdapter, type CompiledAdapter, type CompiledFieldRule } from '../../sites/adapter-compile';
import { normalizeDoi } from '../standard/doi';
import type { PaperFields } from '../standard/meta-tags';
import {
  cleanLabel,
  cleanValue,
  isUsableTitle,
  parsePages,
  parseYear,
  q,
  qAll,
  parseVolumeIssue,
  textOf,
  type ParentNodeLike,
} from '../text';
import type { TextRules } from '../text-rules';

function readElement(element: Element | null, attr: string | undefined): string {
  if (!element) return '';
  return cleanValue(attr ? element.getAttribute(attr) : textOf(element));
}

function applyRule(doc: ParentNodeLike, rule: CompiledFieldRule): string {
  let value = rule.all
    ? qAll(doc, rule.selector)
        .map((element) => readElement(element, rule.attr))
        .filter(Boolean)
        .join(';')
    : readElement(q(doc, rule.selector), rule.attr);
  if (value && rule.pattern) {
    const match = rule.pattern.exec(value);
    value = match ? (match[1] ?? match[0]) : '';
  }
  for (const strip of rule.strip) value = value.replace(new RegExp(strip.source, `${strip.flags}g`), '');
  return cleanValue(value);
}

function firstValue(doc: ParentNodeLike, rules: CompiledFieldRule[] | undefined): string {
  for (const rule of rules || []) {
    const value = applyRule(doc, rule);
    if (value) return value;
  }
  return '';
}

/** 표 라벨 하나의 값: "라벨 | 값" 행, th·dt 다음 요소. 라벨은 cleanLabel 모양으로 견준다(공백 없이) */
export function valueForLabel(doc: ParentNodeLike, label: string): string {
  for (const row of qAll(doc, 'tr')) {
    const cells = qAll(row, 'th, td');
    if (cells.length >= 2 && cleanLabel(textOf(cells[0])) === label)
      return cleanValue(cells.slice(1).map(textOf).join(' '));
  }
  for (const element of qAll(doc, 'th, dt')) {
    if (cleanLabel(textOf(element)) !== label) continue;
    let sibling = element.nextElementSibling;
    while (sibling && /^(script|style)$/i.test(sibling.tagName || '')) sibling = sibling.nextElementSibling;
    const value = cleanValue(textOf(sibling));
    if (value) return value;
  }
  return '';
}

/** 어댑터로 칸 하나의 글자를 읽는다. withLabels면 fields가 값을 내지 못할 때 labels의 표 라벨로 */
export function readAdapterValue(
  doc: ParentNodeLike,
  adapter: SiteAdapter,
  field: AdapterField,
  withLabels = false,
  /** 미리 컴파일한 규칙(한 번의 추출에서 칸마다 다시 컴파일하지 않게) */
  compiled: CompiledAdapter['fields'] = buildAdapter(adapter).fields,
): string {
  const declared = firstValue(doc, compiled[field]);
  if (declared || !withLabels) return declared;
  for (const [label, target] of Object.entries(adapter.labels ?? {})) {
    if (target !== field) continue;
    const found = valueForLabel(doc, label);
    if (found) return found;
  }
  return '';
}

/** 칸마다 읽은 글자 → legacy 논문 메타데이터 모양 */
function fieldsFromValues(value: (field: AdapterField) => string, text: TextRules): PaperFields {
  const out: PaperFields = {};
  const title = value('title');
  if (title && isUsableTitle(title)) Object.assign(out, text.splitTitle(title));
  const subtitle = value('subtitle');
  if (subtitle) out.titleSub = subtitle;
  const author = value('author');
  if (author) {
    const authors = text.splitAuthors(author);
    if (authors.length) out.authors = authors;
  }
  const journal = value('containerTitle');
  if (journal) out.journalName = text.cleanName(journal);
  const publisher = value('publisher');
  if (publisher) out.publisher = text.cleanName(publisher);
  const year = parseYear(value('year'));
  if (year) out.year = year;
  // 권·호: 숫자 하나("12", "3-1")면 그대로, "제12권 제3호"·"Vol. 18, No. 2" 같은 글이면 나눠 읽는다(5.5: 학습한 규칙이
  // "권호" 칸 하나를 권으로 고르면 통째로 들어가 표 라벨이 나눠 읽은 값을 덮었다). 숫자가 없는 글은 버린다.
  const plain = (v: string) => /^[\dA-Za-z.-]{1,12}$/.test(v);
  const volumeText = value('volume');
  const issueText = value('issue');
  if (volumeText && plain(volumeText)) out.volume = volumeText;
  else if (/\d/.test(volumeText)) {
    const parsed = parseVolumeIssue(volumeText);
    if (parsed.volume) out.volume = parsed.volume;
    if (parsed.issue && !issueText) out.issue = parsed.issue;
  }
  if (issueText && plain(issueText)) out.issue = issueText;
  else if (/\d/.test(issueText)) {
    const parsed = parseVolumeIssue(issueText);
    const issue = parsed.issue || parsed.volume;
    if (issue) out.issue = issue;
  }
  const page = value('page');
  if (page) Object.assign(out, parsePages(page));
  const doi = normalizeDoi(value('DOI'));
  if (doi) out.doi = doi;
  // 학위논문: legacy 메타데이터의 학과·학위 칸
  const department = value('department');
  if (department) out.thesisDept = department;
  const genre = value('genre');
  if (genre) out.thesisDegree = genre;
  return out;
}

/**
 * 어댑터의 fields로 문서에서 읽은 값. 규칙이 없거나 값이 없으면 빈 객체.
 * withLabels(5.5, 학습한 어댑터): fields가 값을 내지 못한 칸은 labels의 표 라벨로 읽는다.
 */
export function readAdapterFields(
  doc: ParentNodeLike,
  adapter: SiteAdapter,
  text: TextRules,
  withLabels = false,
): PaperFields {
  const hasLabels = withLabels && Object.keys(adapter.labels ?? {}).length > 0;
  if (!adapter.fields && !hasLabels) return {};
  const compiled = buildAdapter(adapter).fields;
  return fieldsFromValues((field) => readAdapterValue(doc, adapter, field, withLabels, compiled), text);
}
