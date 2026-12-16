// 6.3(PLAN.md 12.2): pdf.js가 돌려준 글자 조각에서 쪽 글, DOI 후보, 글자 층 상태를 만든다(pdf.js에 기대지 않는 순수 함수).
import { normalizeDoi } from '../extract/standard/doi';

/** pdf.js TextItem 중 쓰는 부분 */
export interface PdfTextItem {
  str: string;
  hasEOL?: boolean;
  width?: number;
  transform?: number[];
}

export interface PageText {
  text: string;
  /** 글자가 비었는데 폭이 있는 조각의 폭 합(글리프는 그렸지만 유니코드를 모르는 글자: 깨진 글자 층) */
  unreadableWidth: number;
  /** 글자가 있는 조각의 폭 합 */
  readableWidth: number;
}

/** 조각을 줄로 묶는다. pdf.js가 줄 안의 띄어쓰기는 이미 넣어 주므로 줄 안에서는 그대로 잇는다. */
export function pageText(items: readonly PdfTextItem[]): PageText {
  const lines: string[] = [];
  let line = '';
  let lastY: number | undefined;
  let unreadableWidth = 0;
  let readableWidth = 0;
  for (const item of items) {
    // Chrome이 인쇄한 한글 PDF에서 pdf.js가 낱말 사이 공백을 U+0001로 돌려주기도 한다.
    const str = typeof item.str === 'string' ? item.str.replaceAll('\u0001', ' ') : '';
    const width = Number.isFinite(item.width) ? Math.max(0, item.width as number) : 0;
    const y = item.transform?.[5];
    if (str.trim()) readableWidth += width;
    else if (str === '') unreadableWidth += width;
    // 줄 바꿈 표시가 없어도 높이가 크게 바뀌면 새 줄로 본다.
    if (line && typeof y === 'number' && typeof lastY === 'number' && Math.abs(y - lastY) > 2 && str) {
      lines.push(line);
      line = '';
    }
    line += str;
    if (typeof y === 'number' && str) lastY = y;
    if (item.hasEOL) {
      lines.push(line);
      line = '';
    }
  }
  if (line) lines.push(line);
  return {
    text: lines
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n'),
    unreadableWidth,
    readableWidth,
  };
}

export type DoiSource = 'xmp' | 'info' | 'text';

export interface DoiCandidate {
  doi: string;
  source: DoiSource;
  /** 글에서 찾았으면 쪽 번호(1부터) */
  page?: number;
  /** 바로 앞에 "DOI" 또는 doi.org가 있었는지 */
  labelled: boolean;
}

const LABEL = /(?:\bdoi\b|doi\.org\/)\s*[:：]?\s*$/i;

/** 한 쪽 글에서 DOI 후보를 찾는다. 줄 끝에서 잘린 DOI와 "10.xxxx/ 뒷부분"처럼 띄어진 DOI를 잇는다. */
export function doisInText(text: string, page: number): DoiCandidate[] {
  const lines = text.split('\n');
  const out: DoiCandidate[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = (lines[i] as string)
      // "DOI: 10. 1234 / abc" 같은 라벨 뒤의 띄어쓰기
      .replace(/(\bdoi\b\s*[:：]?\s*)10\s*\.\s*(\d{4,9})\s*\/\s*/gi, '$110.$2/')
      // 접두부만 있고 바로 뒤가 띄어진 경우(pdf.js가 조각 사이에 넣은 공백)
      .replace(/(10\.\d{4,9}\/)\s+(?=[^\s])/g, '$1');
    // 줄 끝의 DOI가 '/', '-', '.', '_'로 끝나면 다음 줄 첫 덩어리를 잇는다.
    const next = lines[i + 1];
    if (next && /10\.\d{4,9}\/[^\s"'<>]*[-./_]$/.test(line)) line += (next.trim().match(/^[^\s"'<>]+/) ?? [''])[0];
    for (const match of line.matchAll(/10\.\d{4,9}\/[^\s"'<>]+/gi)) {
      const doi = normalizeDoi(match[0]);
      if (!doi || /\/$/.test(doi)) continue;
      const index = match.index as number;
      const before = line.slice(Math.max(0, index - 30), index);
      out.push({ doi, source: 'text', page, labelled: LABEL.test(before) });
    }
  }
  return out;
}

export interface DoiPick {
  doi: string;
  candidates: DoiCandidate[];
}

/**
 * 고르는 순서: XMP(prism:doi·dc:identifier) → 문서 속성(Subject 등의 DOI) → 1쪽의 라벨 붙은 DOI → 1쪽의 DOI
 * → 2쪽의 라벨 붙은 DOI → 2쪽의 DOI. 1쪽에도 다른 논문의 DOI가 있을 수 있어 후보는 모두 돌려준다.
 */
export function pickDoi(input: {
  xmp?: readonly unknown[];
  info?: readonly unknown[];
  pages: readonly string[];
}): DoiPick {
  const candidates: DoiCandidate[] = [];
  const seen = new Set<string>();
  const push = (c: DoiCandidate) => {
    const key = c.doi.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };
  for (const value of input.xmp ?? []) {
    const doi = normalizeDoi(value);
    if (doi) push({ doi, source: 'xmp', labelled: true });
  }
  for (const value of input.info ?? []) {
    const doi = normalizeDoi(value);
    if (doi) push({ doi, source: 'info', labelled: true });
  }
  input.pages.forEach((text, i) => {
    const found = doisInText(text, i + 1);
    found.filter((c) => c.labelled).forEach(push);
    found.filter((c) => !c.labelled).forEach(push);
  });
  return { doi: candidates[0]?.doi ?? '', candidates };
}

export type TextStatus = 'text' | 'scanned' | 'garbled';

/** 뜻 있는 글자(한글·라틴 글자·숫자·한자·가나) 수 */
export function meaningfulChars(text: string): number {
  return (
    text.match(/[\p{Script=Hangul}\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Nd}]/gu) ?? []
  ).length;
}

/** 이 수보다 뜻 있는 글자가 적으면 글자 층이 없다고 본다 */
export const MIN_MEANINGFUL_CHARS = 40;

/**
 * 글자 층 상태. 뜻 있는 글자가 적으면 스캔본, 그런데 유니코드를 모르는 글리프(빈 조각·개인 영역·U+FFFD)가 더 많으면 깨진 글자 층.
 * 뜻 있는 글자가 충분해도 모르는 글리프가 절반을 넘으면 깨진 글자 층으로 본다(그대로 쓰면 잘못된 서지가 나온다).
 */
export function textStatus(pages: readonly PageText[]): TextStatus {
  const text = pages.map((p) => p.text).join('\n');
  const meaningful = meaningfulChars(text);
  // 개인 영역·U+FFFD, 그리고 ToUnicode 없는 Type0 글꼴에서 pdf.js가 글자 코드를 그대로 내놓는 제어 문자(U+0001 등)
  // eslint-disable-next-line no-control-regex
  const odd = (text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uE000-\uF8FF\uFFFD]/g) ?? []).length;
  const unreadable = pages.reduce((sum, p) => sum + p.unreadableWidth, 0);
  const readable = pages.reduce((sum, p) => sum + p.readableWidth, 0);
  const mostlyUnreadable = unreadable > readable || odd > meaningful;
  if (meaningful < MIN_MEANINGFUL_CHARS) return mostlyUnreadable && (unreadable > 0 || odd > 0) ? 'garbled' : 'scanned';
  return mostlyUnreadable ? 'garbled' : 'text';
}
