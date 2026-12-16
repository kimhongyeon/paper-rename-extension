// 페이지의 인용 내보내기(BibTeX·RIS) 파서 (PLAN.md 10.1, 4.2). legacy metadata에서 그대로 옮겼다(동작은 같다).
// 사이트가 "인용하기·내보내기"로 페이지에 넣어 둔 BibTeX·RIS 블록을 찾아 읽는다. 값은 legacy 논문 메타데이터의 모양.
// 파싱한 필드 묶음은 모양이 정해지지 않아 이 파일은 any를 쓴다.
/* eslint-disable @typescript-eslint/no-explicit-any -- 위 이유 */
import { cleanValue, parsePages, parseYear, type ParentNodeLike } from '../text';
import { koTextRules } from '../../locale/ko/rules';
import type { TextRules } from '../text-rules';
import { normalizeDoi } from './doi';
import type { PaperFields } from './meta-tags';

const BIBTEX_TYPES = [
  'article',
  'inproceedings',
  'incollection',
  'inbook',
  'book',
  'booklet',
  'phdthesis',
  'mastersthesis',
  'thesis',
  'techreport',
  'report',
  'misc',
  'proceedings',
  'conference',
  'unpublished',
  'manual',
  'online',
].join('|');
export const BIBTEX_ENTRY_PATTERN = new RegExp(`@(?:${BIBTEX_TYPES})\\s*\\{`, 'i');
export const RIS_ENTRY_PATTERN = /(^|\n)\s*TY\s{2}-\s*\w/;

// LaTeX 흔적을 걷어낸다. 국내 DB의 BibTeX는 한글을 그대로 담지만,
// 중괄호 보호({제목})와 이스케이프(\&, \_)는 흔하다.
// 2.14(PLAN.md S14): 왼쪽부터 한 번에 훑는다. 원래는 \{를 {로 되돌린 뒤 모든 중괄호를 지워
// 값에 들어 있던 중괄호가 사라졌다. 내보내기(escapeBibtexValue)가 쓰는 \textbackslash{} 등도 되돌린다.
const LATEX_TEXT_SYMBOLS = { textbackslash: '\\', textasciitilde: '~', textasciicircum: '^' };

export function stripLatex(value: unknown): string {
  return String(value || '')
    .replace(
      /\\(textbackslash|textasciitilde|textasciicircum)(?:\{\}|\s+|(?![A-Za-z]))|\\[a-zA-Z]+\s*|\\(.)|[{}]/g,
      (match, symbol, escaped) => {
        if (symbol) return LATEX_TEXT_SYMBOLS[symbol as keyof typeof LATEX_TEXT_SYMBOLS];
        if (escaped !== undefined) return escaped;
        if (match === '{' || match === '}') return '';
        return ' ';
      },
    )
    .replace(/\s+/g, ' ')
    .trim();
}

// BibTeX 값은 중첩 중괄호를 담을 수 있어 정규식 하나로는 못 자른다.
// field = { ... } / field = "..." / field = 123 을 모두 훑는다.
function parseBibtexFields(text: string): Record<string, string> {
  const source = String(text || '');
  const start = source.search(BIBTEX_ENTRY_PATTERN);
  if (start < 0) {
    return {};
  }
  const fields: any = {};
  let index = source.indexOf('{', start) + 1;
  // 엔트리 타입(@article, @phdthesis 등)도 학위논문 판별에 쓴다
  // BIBTEX_ENTRY_PATTERN이 엔트리 종류를 확인했으므로 같은 위치에 영문 종류가 반드시 있다.
  const typeMatch = source.slice(start).match(/@([A-Za-z]+)/) as RegExpMatchArray;
  fields._type = (typeMatch[1] as string).toLowerCase();
  while (index < source.length) {
    const keyMatch: any = /([A-Za-z][A-Za-z0-9_-]*)\s*=\s*/.exec(source.slice(index));
    if (!keyMatch) {
      break;
    }
    const key = keyMatch[1].toLowerCase();
    let cursor = index + keyMatch.index + keyMatch[0].length;
    let value: string;
    const opener = source[cursor];
    if (opener === '{') {
      let depth = 0;
      let end = cursor;
      while (end < source.length) {
        // 이스케이프한 문자(\{, \})는 깊이에 세지 않는다.
        if (source[end] === '\\') {
          end += 2;
          continue;
        }
        if (source[end] === '{') depth += 1;
        else if (source[end] === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
        end += 1;
      }
      value = source.slice(cursor + 1, end);
      cursor = end + 1;
    } else if (opener === '"') {
      const end = source.indexOf('"', cursor + 1);
      value = end < 0 ? source.slice(cursor + 1) : source.slice(cursor + 1, end);
      cursor = end < 0 ? source.length : end + 1;
    } else {
      const end = source.slice(cursor).search(/[,}\n]/);
      value = end < 0 ? source.slice(cursor) : source.slice(cursor, cursor + end);
      cursor += end < 0 ? value.length : end;
    }
    if (!fields[key]) {
      fields[key] = stripLatex(value);
    }
    index = cursor;
    // 엔트리 끝
    if (source[index] === '}' && !/[A-Za-z]\s*=/.test(source.slice(index, index + 40))) {
      break;
    }
  }
  return fields;
}

function bibtexAuthors(value: unknown): string[] {
  const raw = String(value || '');
  if (!raw) {
    return [];
  }
  // BibTeX 저자 구분자는 " and ". 각 저자는 "성, 이름" 또는 "이름 성".
  return raw
    .split(/\s+and\s+/i)
    .map((name) => {
      const parts: any[] = String(name).split(',');
      // 한국어 이름은 "홍길동" 한 덩어리라 그대로 둔다.
      // 영문 "Hong, Gil-dong"만 뒤집어 자연 표기로 만든다.
      if (parts.length === 2 && /[A-Za-z]/.test(name) && !/[가-힣]/.test(name)) {
        return `${parts[1].trim()} ${parts[0].trim()}`.trim();
      }
      return parts[0].trim();
    })
    .map(cleanValue)
    .filter(Boolean);
}

export function parseBibtex(text: unknown, rules: TextRules = koTextRules): PaperFields {
  const fields = parseBibtexFields(text as string);
  if (!fields || !Object.keys(fields).length) {
    return {};
  }
  const out: any = {};
  const authors = bibtexAuthors(fields.author);
  if (authors.length) {
    out.authors = authors;
  }
  if (fields.title) {
    Object.assign(out, rules.splitTitle(cleanValue(fields.title)));
  }
  const journal = fields.journal || fields.booktitle || fields.series;
  if (journal) {
    out.journalName = cleanValue(journal);
  }
  // 학위논문은 school/institution이 발행기관이다.
  const publisher = fields.publisher || fields.school || fields.institution;
  if (publisher) {
    out.publisher = cleanValue(publisher);
  }
  if (fields.volume) {
    out.volume = cleanValue(fields.volume);
  }
  if (fields.number || fields.issue) {
    out.issue = cleanValue(fields.number || fields.issue);
  }
  if (fields.year) {
    out.year = parseYear(fields.year);
  }
  if (fields.pages) {
    Object.assign(out, parsePages(fields.pages));
  }
  if (fields.doi) {
    out.doi = normalizeDoi(fields.doi);
  }
  if (fields.school || fields._type === 'phdthesis' || fields._type === 'mastersthesis') {
    out.thesisInstitution = cleanValue(fields.school || fields.institution || '');
    if (fields._type === 'phdthesis') {
      out.thesisDegree = '박사';
    } else if (fields._type === 'mastersthesis') {
      out.thesisDegree = '석사';
    }
  }
  return out;
}

export function parseRis(text: unknown, rules: TextRules = koTextRules): PaperFields {
  const source = String(text || '');
  if (!RIS_ENTRY_PATTERN.test(source)) {
    return {};
  }
  const tags: any = {};
  const authors: any[] = [];
  source.split(/\r?\n/).forEach((line) => {
    const match: any = /^\s*([A-Z][A-Z0-9])\s{2}-\s?(.*)$/.exec(line);
    if (!match) {
      return;
    }
    const tag = match[1];
    const value = cleanValue(match[2]);
    if (!value) {
      return;
    }
    if (tag === 'AU' || tag === 'A1') {
      // RIS 저자도 "성, 이름" 표기를 쓴다.
      const parts: any[] = value.split(',');
      authors.push(
        parts.length === 2 && /[A-Za-z]/.test(value) && !/[가-힣]/.test(value)
          ? `${parts[1].trim()} ${parts[0].trim()}`.trim()
          : parts[0].trim(),
      );
      return;
    }
    if (!tags[tag]) {
      tags[tag] = value;
    }
  });
  if (!Object.keys(tags).length && !authors.length) {
    return {};
  }
  const out: any = {};
  if (authors.length) {
    out.authors = authors.map(cleanValue).filter(Boolean);
  }
  const title = tags.TI || tags.T1;
  if (title) {
    Object.assign(out, rules.splitTitle(title));
  }
  const journal = tags.T2 || tags.JO || tags.JF || tags.J2;
  if (journal) {
    out.journalName = journal;
  }
  if (tags.PB) {
    out.publisher = tags.PB;
  }
  if (tags.VL) {
    out.volume = tags.VL;
  }
  if (tags.IS) {
    out.issue = tags.IS;
  }
  if (tags.SP) {
    out.pageFirst = String(tags.SP).replace(/\D/g, '') || '';
  }
  if (tags.EP) {
    out.pageLast = String(tags.EP).replace(/\D/g, '') || '';
  }
  const year = tags.PY || tags.Y1 || tags.DA;
  if (year) {
    out.year = parseYear(year);
  }
  if (tags.DO) {
    out.doi = normalizeDoi(tags.DO);
  }
  return out;
}

export function parseCitationExport(text: unknown): PaperFields {
  const source = String(text || '');
  if (BIBTEX_ENTRY_PATTERN.test(source)) {
    return parseBibtex(source);
  }
  if (RIS_ENTRY_PATTERN.test(source)) {
    return parseRis(source);
  }
  return {};
}

// 페이지 안에 놓인 BibTeX/RIS 블록을 찾는다. 사이트가 "인용하기" 패널에
// 숨겨 두는 경우가 많아, 눈에 보이지 않아도 DOM에는 있다.
const CITATION_EXPORT_SELECTORS = [
  '#BibTex',
  '#bibtex',
  '#Bibtex',
  '.bibtex',
  "[id*='ibTex']",
  "[id*='ibtex']",
  '#RIS',
  '#ris',
  '.ris',
  "[id*='endnote']",
  "[id*='EndNote']",
  'textarea',
  'pre',
];

export function findCitationExportText(doc: ParentNodeLike): string {
  if (!doc || typeof doc.querySelectorAll !== 'function') {
    return '';
  }
  let scanned = 0;
  for (const selector of CITATION_EXPORT_SELECTORS) {
    let nodes;
    try {
      nodes = doc.querySelectorAll(selector);
    } catch (_error) {
      continue;
    }
    for (const node of Array.from(nodes || [])) {
      // 페이지 전체를 훑지 않도록 상한을 둔다.
      if (scanned > 40) {
        return '';
      }
      scanned += 1;
      const text = String((node && ((node as HTMLTextAreaElement).value || node.textContent)) || '');
      if (text.length > 20000) {
        continue;
      }
      if (BIBTEX_ENTRY_PATTERN.test(text) || RIS_ENTRY_PATTERN.test(text)) {
        return text;
      }
    }
  }
  return '';
}

// 중첩 중괄호가 있어 정규식으로는 엔트리 끝을 못 찾는다. 여는 중괄호부터
// 깊이를 세어 짝이 맞는 지점까지 잘라낸다.
export function sliceBibtexEntry(source: string, start: number): string {
  const open = source.indexOf('{', start);
  if (open < 0) {
    return '';
  }
  let depth = 0;
  const limit = Math.min(source.length, open + 8000);
  for (let index = open; index < limit; index += 1) {
    const char = source[index];
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }
  return '';
}
