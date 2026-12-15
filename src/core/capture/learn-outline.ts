// "이 사이트 학습"(5.5, PLAN.md 11.6의 2)의 콘텐츠 스크립트 쪽.
// 1) 페이지의 축약 개요: 글자를 가진 요소마다 번호·태그·클래스·글자 앞부분(표 값이면 라벨)을 한 줄로 적는다.
// 2) 모델이 칸마다 고른 번호 → 다른 논문 페이지에서도 맞을 선택자(또는 표 라벨)를 확장이 만든다. 모델은 선택자를 쓰지 않는다
//    (작은 내장 모델이 선택자를 지어내면 이 페이지에만 맞거나 틀린 문법이 나오기 쉽다).
// 3) 만든 어댑터를 검사(core/sites/user-adapter)하고 이 페이지에 적용해, 값이 나온 칸만 남긴다.
// 페이지 글은 백그라운드가 untrusted()로 감싸 모델에 넘긴다. 여기서는 모델을 부르지 않는다.
// 콘텐츠 스크립트에서 돈다: zod·템플릿 엔진을 가져오지 않는다.
import { readAdapterValue, valueForLabel } from '../extract/sites/adapter-fields';
import { normalizeDoi } from '../extract/standard/doi';
import {
  cleanLabel,
  cleanValue,
  parsePages,
  parseYear,
  parseVolumeIssue,
  isMetadataUiLabel,
  isUsableTitle,
  qAll,
  type ParentNodeLike,
} from '../extract/text';
import {
  checkLearnedAdapter,
  isStableSelector,
  LEARNABLE_FIELDS,
  toSiteAdapter,
  USER_ADAPTER_LABEL_MAX,
  type LearnableField,
  type LearnedAdapter,
} from '../sites/user-adapter';
import type { FieldRule } from '../sites/adapter';

/** 개요의 최대 글자 수(내장 모델 문맥 9216토큰에서 지시문·답을 뺀 만큼, 5.2) */
export const OUTLINE_MAX_CHARS = 5000;
/** 개요에 넣는 요소 수 */
export const OUTLINE_MAX_ITEMS = 200;
const LINE_TEXT_MAX = 100;
const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'NAV',
  'FOOTER',
  'IFRAME',
  'SELECT',
  'OPTION',
  'BUTTON',
  'INPUT',
  'TEXTAREA',
  'FORM',
]);

export interface PageOutline {
  /** 모델에 넘기는 글. 한 줄에 요소 하나: `[번호] 태그.클래스 "글자"` (표 값이면 `(label: 라벨)`) */
  text: string;
  /** 번호 → 요소 */
  elements: Element[];
}

/** 이 요소의 직접 글자(자식 요소의 글자는 빼고) */
function ownText(element: Element): string {
  let text = '';
  element.childNodes.forEach((node) => {
    if (node.nodeType === 3) text += node.textContent || '';
  });
  return cleanValue(text);
}

/** 클래스 이름 중 다른 페이지에도 있을 만한 것(숫자가 이어지지 않고 짧은 것) */
function stableClasses(element: Element): string[] {
  return Array.from(element.classList || [])
    .filter((name) => /^[A-Za-z_-][\w-]{0,39}$/.test(name) && !/\d{3,}/.test(name))
    .slice(0, 3);
}

function describe(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const classes = stableClasses(element);
  return classes.length ? `${tag}.${classes.join('.')}` : tag;
}

/** 표 값 칸(td·dd 또는 그 안)의 라벨 글자. 없으면 빈 문자열 */
export function labelFor(element: Element): string {
  const cell = element.closest('td, dd');
  if (!cell) return '';
  if (cell.tagName === 'DD') {
    let previous = cell.previousElementSibling;
    while (previous && previous.tagName !== 'DT') previous = previous.previousElementSibling;
    return previous ? cleanValue(previous.textContent) : '';
  }
  const row = cell.parentElement;
  const first = row?.firstElementChild;
  if (!first || first === cell) return '';
  return /^(TH|TD)$/.test(first.tagName) ? cleanValue(first.textContent) : '';
}

function hidden(element: Element): boolean {
  return element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('hidden');
}

/** 페이지의 축약 개요 */
export function buildOutline(doc: Document, maxChars = OUTLINE_MAX_CHARS): PageOutline {
  const elements: Element[] = [];
  const lines: string[] = [];
  let size = 0;
  const visit = (element: Element) => {
    if (elements.length >= OUTLINE_MAX_ITEMS || size >= maxChars) return;
    if (SKIP_TAGS.has(element.tagName.toUpperCase()) || hidden(element)) return;
    if (
      element.getAttribute('role') === 'navigation' ||
      element.matches('.breadcrumb, .breadcrumbs, [itemtype$="/BreadcrumbList"]')
    )
      return;
    const text = ownText(element);
    if (text.length >= 2) {
      const label = labelFor(element);
      const clipped = text.length > LINE_TEXT_MAX ? `${text.slice(0, LINE_TEXT_MAX)}…` : text;
      const line = `[${elements.length}] ${describe(element)} "${clipped}"${label && label !== text ? ` (label: ${label.slice(0, USER_ADAPTER_LABEL_MAX)})` : ''}`;
      if (size + line.length + 1 > maxChars) {
        size = maxChars;
        return;
      }
      elements.push(element);
      lines.push(line);
      size += line.length + 1;
    }
    for (const child of Array.from(element.children)) visit(child);
  };
  if (doc.body) visit(doc.body);
  return { text: lines.join('\n'), elements };
}

/** 선택자 후보: 태그·클래스, 부모의 태그·클래스로 좁힌 것, 안정적인 id, itemprop */
function selectorCandidates(element: Element): string[] {
  const tag = element.tagName.toLowerCase();
  const classes = stableClasses(element);
  const own = [
    ...classes.map((name) => `${tag}.${name}`),
    ...(classes.length > 1 ? [`${tag}.${classes.join('.')}`] : []),
  ];
  const out = [...own];
  const parent = element.parentElement;
  if (parent && parent.tagName !== 'BODY') {
    const scope = describe(parent);
    for (const selector of own.length ? own : [tag]) out.push(`${scope} ${selector}`);
    const grand = parent.parentElement;
    if (grand && grand.tagName !== 'BODY') {
      const grandScope = describe(grand);
      for (const selector of own.length ? own : [tag]) out.push(`${grandScope} ${scope} ${selector}`);
    }
  }
  const itemprop = element.getAttribute('itemprop');
  if (itemprop && /^[A-Za-z]{1,30}$/.test(itemprop)) out.push(`[itemprop="${itemprop}"]`);
  if (element.id && /^[A-Za-z][\w-]{0,39}$/.test(element.id)) out.push(`#${element.id}`);
  out.push(tag);
  return out.filter(isStableSelector);
}

/**
 * 고른 요소들을 읽는 선택자. 하나면 첫 일치가 그 요소인 것, 여럿이면(저자) 모두를 담고 20개를 넘지 않는 것.
 * 다른 페이지에 맞을 모양(isStableSelector)만 쓴다. 없으면 빈 문자열.
 */
export function selectorFor(doc: ParentNodeLike, chosen: Element[]): string {
  const [first] = chosen;
  if (!first) return '';
  for (const selector of selectorCandidates(first)) {
    const matched = qAll(doc, selector);
    if (chosen.length === 1 ? matched[0] === first : chosen.every((el) => matched.includes(el)) && matched.length <= 20)
      return selector;
  }
  return '';
}

export type LearnPicks = Partial<Record<LearnableField, number[]>>;

export type BuiltAdapter =
  | { ok: true; adapter: LearnedAdapter; preview: Partial<Record<LearnableField, string>> }
  | { ok: false; reason: 'nothing-found' | 'invalid' };

// 한 칸에 권·호가 함께 있으면 권 규칙 하나로 두 값을 읽는다.
// 모델이 건너뛴 칸은 모델이 고른 서지 표 안에서만 보완한다.
function completeTablePicks(doc: Document, outline: PageOutline, picks: LearnPicks): LearnPicks {
  const selected = new Set(Object.values(picks).flat());
  const tables = new Set([...selected].map((index) => outline.elements[index]?.closest('table, dl')).filter(Boolean));
  const volumes: number[] = [];
  const pages: number[] = [];
  let pageCells = 0;
  const years: number[] = [];
  let yearCells = 0;
  outline.elements.forEach((element, index) => {
    const table = element.closest('table, dl');
    if (!table || !tables.has(table)) return;
    const label = cleanLabel(labelFor(element));
    if (/^권호(?:사항)?$/.test(label)) {
      const { volume, issue } = parseVolumeIssue(element.textContent);
      if (volume && issue) volumes.push(index);
    } else if (
      /^(?:발행(?:년월일|연월일|년월|연월|년도|연도|년|일자?|시기)|출판(?:연도|년도|년|일)|게재(?:연도|년도|년|일)|published|publication(?:date|year)|yearofpublication|year)$/i.test(
        label,
      )
    ) {
      yearCells += 1;
      const text = cleanValue(element.textContent);
      const dates = text.match(/\d{4,}/g);
      if (dates?.length === 1 && dates[0] === parseYear(text) && valueForLabel(doc, label) === text) years.push(index);
    } else if (/^(?:수록면|수록쪽|페이지|쪽수?|pages?|pagerange)$/i.test(label)) {
      pageCells += 1;
      const text = cleanValue(element.textContent);
      if (!/^(?:pp?\.\s*)?\d+\s*(?:--?|[–—~〜])\s*\d+\s*쪽?$/i.test(text)) return;
      const { pageFirst, pageLast } = parsePages(text);
      // 저장한 라벨이 실제로 같은 값을 읽을 때만 보완한다.
      if (Number(pageFirst) <= Number(pageLast) && valueForLabel(doc, label) === text) pages.push(index);
    }
  });
  const result = { ...picks };
  if (volumes.length === 1) {
    result.volume = volumes;
    result.issue = [];
  }
  // 명시된 날짜와 쪽을 모델이 다른 칸에 배정해도 해당 요소는 원래 용도로만 쓴다.
  function assignUnique(field: 'page' | 'year', count: number, candidates: number[]) {
    const [index] = candidates;
    if (count !== 1 || index === undefined) return;
    for (const other of LEARNABLE_FIELDS) {
      const indexes = result[other];
      if (indexes?.includes(index)) result[other] = indexes.filter((i) => i !== index);
    }
    result[field] = [index];
  }
  assignUnique('page', pageCells, pages);
  assignUnique('year', yearCells, years);
  return result;
}

/**
 * 모델이 칸마다 고른 번호 → 학습한 어댑터. 표 값은 라벨로(다른 페이지에서 행 순서가 달라도 맞는다), 나머지는 선택자로.
 * 이 페이지에 적용해 값이 나온 칸만 남기고, 쓸 만한 제목이나 저자가 없으면 실패다.
 */
export function buildLearnedAdapter(doc: Document, outline: PageOutline, modelPicks: LearnPicks): BuiltAdapter {
  const picks = completeTablePicks(doc, outline, modelPicks);
  const fields: Record<string, FieldRule[]> = {};
  const labels: Record<string, LearnableField> = {};
  // 요소 하나는 칸 하나에만 쓴다(5.5 평가: 모델이 부제 요소를 '호'로도 골랐다). LEARNABLE_FIELDS 순서(제목·부제·저자 …)가 앞선다.
  const used = new Set<number>();
  for (const field of LEARNABLE_FIELDS) {
    const indexes = (picks[field] ?? []).filter(
      (index) => Number.isInteger(index) && index >= 0 && index < outline.elements.length && !used.has(index),
    );
    indexes.forEach((index) => used.add(index));
    const chosen = indexes.map((index) => outline.elements[index] as Element);
    if (!chosen.length) continue;
    // KCI의 한국어 제목 옆 영어 제목은 부제가 아닌 대등제목이다.
    if (field === 'subtitle' && chosen[0]?.matches('#artiTitle + small.eng')) continue;
    const many = field === 'author' && chosen.length > 1;
    const label = many ? '' : cleanLabel(labelFor(chosen[0] as Element));
    if (label && label.length <= USER_ADAPTER_LABEL_MAX && !labels[label] && valueForLabel(doc, label)) {
      labels[label] = field;
      continue;
    }
    const selector = selectorFor(doc, many ? chosen : chosen.slice(0, 1));
    if (selector) fields[field] = [{ selector, ...(many ? { all: true } : {}) }];
  }
  const raw = {
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(Object.keys(labels).length ? { labels } : {}),
  };
  const checked = checkLearnedAdapter(raw);
  if (!checked.ok) return { ok: false, reason: Object.keys(raw).length ? 'invalid' : 'nothing-found' };

  // 이 페이지에 적용해 본다. 값이 없는 칸은 뺀다.
  const site = toSiteAdapter('example.com', checked.adapter);
  const preview: Partial<Record<LearnableField, string>> = {};
  const kept: LearnedAdapter = {};
  for (const field of LEARNABLE_FIELDS) {
    const rawValue = readAdapterValue(doc, site, field, true);
    const value = field === 'DOI' ? normalizeDoi(rawValue) : rawValue;
    if (!value || isMetadataUiLabel(value) || (field === 'title' && !isUsableTitle(value))) continue;
    preview[field] = value;
    const rules = checked.adapter.fields?.[field];
    if (rules) kept.fields = { ...kept.fields, [field]: rules };
    for (const [label, target] of Object.entries(checked.adapter.labels ?? {}))
      if (target === field) kept.labels = { ...kept.labels, [label]: target };
  }
  if (preview.volume) {
    const { volume, issue } = parseVolumeIssue(preview.volume);
    if (volume && issue) {
      preview.volume = volume;
      preview.issue ||= issue;
    }
  }
  if (!preview.title && !preview.author) return { ok: false, reason: 'nothing-found' };
  return { ok: true, adapter: kept, preview };
}
