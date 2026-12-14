// BibItem → BibTeX·RIS (PLAN.md 9.1, 3.4). legacy/paper/metadata.ts의 renderBibtex·renderRis를 새 모델로 옮겼다.
// 출력 형식은 legacy와 같다(2.14의 BibTeX 이스케이프 포함). legacy 쪽 함수는 메타데이터를 정리(normalizeMetadata)한 뒤
// BibItem으로 바꿔 여기에 넘긴다.
import type { BibItem } from '../model/bib-item';
import { nameText } from './authors';

function normalize(value: unknown): string {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function authorList(item: BibItem): string[] {
  return (item.author || []).map((name) => nameText(name)).filter(Boolean);
}

function yearText(item: BibItem): string {
  return item.issued && item.issued.year ? String(item.issued.year) : '';
}

function fullTitle(item: BibItem): string {
  const main = normalize(item.title);
  const sub = normalize(item.subtitle);
  return sub ? `${main}: ${sub}` : main;
}

function pageParts(item: BibItem): { first: string; last: string } {
  const [first = '', last = ''] = normalize(item.page).split('-');
  return { first: first.trim(), last: last.trim() };
}

// BibTeX 인용 키. 국내 논문은 로마자 표기가 없어 ASCII만 남기면 전부
// "paper2025"로 충돌한다. 최근 BibTeX 도구(biber, Zotero, BibLaTeX)는 UTF-8
// 키를 그대로 받으므로, ASCII가 없으면 한글 이름을 그대로 쓴다.
export function citationKey(item: BibItem): string {
  const author = authorList(item)[0] || '';
  const asciiAuthor = author.replace(/[^A-Za-z]/g, '').toLowerCase();
  const keyAuthor = asciiAuthor || author.replace(/[^A-Za-z0-9가-힣]/g, '');
  const year = yearText(item).replace(/\D/g, '');
  const firstWord = normalize(item.title).split(/\s+/)[0] || '';
  const titleWord = firstWord.replace(/[^A-Za-z0-9가-힣]/g, '').slice(0, 12);
  return [keyAuthor || 'paper', year, titleWord].filter(Boolean).join('') || 'paper';
}

// 2.14(PLAN.md S14): BibTeX 값의 특수 문자를 이스케이프한다. 그대로 두면 짝이 안 맞는 중괄호가 엔트리를 깨뜨리고
// %는 주석, &·#·_·$는 LaTeX 오류가 된다. 가져올 때는 legacy metadata의 stripLatex가 되돌린다.
const BIBTEX_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  // JabRef가 뒤따르는 문자까지 명령으로 읽지 않도록 빈 그룹으로 끝을 구분한다.
  _: '\\_{}',
  $: '\\$',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

export function escapeBibtexValue(value: string): string {
  return value.replace(/[\\{}%&#_$~^]/g, (char) => BIBTEX_ESCAPES[char] as string);
}

// url·doi는 BibLaTeX가 글자 그대로 읽는다. 이스케이프하면 역슬래시가 남으므로 그대로 두고,
// 엔트리를 깨뜨릴 수 있는 중괄호와 역슬래시만 퍼센트 인코딩한다.
export function verbatimBibtexValue(value: string): string {
  return value.replace(/[{}\\]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function bibtexType(item: BibItem): string {
  if (item.type !== 'thesis') return 'article';
  // legacy: 학위 값이 있으면 학위로, 없으면 발행기관 문구로 박사·석사를 가린다.
  const degreeSource = normalize(item.genre) || normalize(item.publisher);
  return degreeSource.includes('박사') ? 'phdthesis' : 'mastersthesis';
}

export function renderBibtex(item: BibItem): string {
  const isThesis = item.type === 'thesis';
  const lines: string[] = [];
  const push = (key: string, value: unknown) => {
    const text = normalize(value);
    if (text) {
      const encoded = key === 'url' || key === 'doi' ? verbatimBibtexValue(text) : escapeBibtexValue(text);
      lines.push(`  ${key} = {${encoded}}`);
    }
  };
  push('author', authorList(item).join(' and '));
  push('title', fullTitle(item));
  if (isThesis) {
    push('school', item.publisher);
  } else {
    push('journal', item.containerTitle);
    push('publisher', item.publisher);
  }
  push('year', yearText(item));
  push('volume', item.volume);
  push('number', item.issue);
  const { first, last } = pageParts(item);
  if (first) {
    push('pages', last ? `${first}--${last}` : first);
  }
  push('doi', item.DOI);
  push('url', item.URL);
  return `@${bibtexType(item)}{${citationKey(item)},\n${lines.join(',\n')}\n}\n`;
}

export function renderRis(item: BibItem): string {
  const isThesis = item.type === 'thesis';
  const lines = [`TY  - ${isThesis ? 'THES' : 'JOUR'}`];
  const push = (tag: string, value: unknown) => {
    const text = normalize(value);
    if (text) {
      lines.push(`${tag}  - ${text}`);
    }
  };
  authorList(item).forEach((name) => push('AU', name));
  push('TI', fullTitle(item));
  if (isThesis) {
    push('PB', item.publisher);
  } else {
    push('T2', item.containerTitle);
    push('PB', item.publisher);
  }
  push('PY', yearText(item));
  push('VL', item.volume);
  push('IS', item.issue);
  const { first, last } = pageParts(item);
  push('SP', first);
  push('EP', last);
  push('DO', item.DOI);
  push('UR', item.URL);
  lines.push('ER  - ');
  return `${lines.join('\n')}\n`;
}
