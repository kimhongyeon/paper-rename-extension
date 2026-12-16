// 자연어 프리셋의 문장 읽기(5.6). 내장 모델의 답을 사용자 문장에 대조한다: extract-bib가 답을 페이지 글에 대조하는 것과 같다.
// 5.6 평가에서 내장 모델은 말한 순서를 무시하고(제목 먼저 → 저자·연도·제목), 괄호를 아무렇게나 붙이고, 말하지 않은 필드를
// 더했다. 그래서 문장에서 알 수 있는 것은 문장이 정한다:
// - 필드와 순서: 쪽(논문·보고서)마다의 동의어(한국어·영어)를 찾아, 처음 나온 자리 순서로.
// - 괄호: 괄호 말(낫표·겹낫표·괄호·따옴표·꺾쇠, 기호, 영어 이름)이 없으면 모두 기본 괄호. 있으면 가장 가까운 필드에
//   ("괄호 안에 연도"처럼 "안에/속에"가 붙으면 뒤 필드에). "없이·빼고·without"이 붙으면 괄호 없음.
// - 구분자: 이웃한 두 필드 사이의 글이 문장부호·공백뿐이면 그것, 아니면 ", ".
// - 저자 수("두 명까지", "첫 저자만", "first author only", "at most 2 authors")와 영어 양식("English style", "et al.").
// 한계(기록): 말한 순서가 아니라 "제목 앞에 저자"처럼 위치 말로 순서를 정한 문장은 틀린다.
// 콘텐츠 스크립트에는 들어가지 않는다(옵션 화면·평가에서 쓴다).
import type { FieldKey, FieldOptions, Token } from '../../format/template';
import type { OutputLocaleId } from '../../locale/output';

type Side = 'paper' | 'report';
type Wrap = NonNullable<FieldOptions['wrap']>;

const WORD = (english: string) => `\\b${english}\\b`;

/** 필드마다의 동의어. 긴 말이 먼저 맞도록 정규식 안에서 길이순으로 적는다 */
const SYNONYMS: Record<Side, Partial<Record<FieldKey, string[]>>> = {
  paper: {
    authors: [
      '지은이',
      '글쓴이',
      '저자',
      '필자',
      '작성자',
      '연구자',
      WORD('first author'),
      WORD('authors?'),
      WORD('writers?'),
    ],
    year: [
      '발행\\s*연도',
      '발행\\s*년도',
      '발행년',
      '출판\\s*연도',
      '출판\\s*년도',
      '출판년',
      '출간\\s*연도',
      '연도',
      '년도',
      WORD('pub(?:lication)?\\.?\\s*year'),
      WORD('years?'),
      WORD('date'),
    ],
    title: ['논문\\s*제목', '논문명', '제목', '표제', WORD('paper title'), WORD('titles?')],
    journal: [
      '학술지명',
      '학술지',
      '저널',
      '게재지',
      '수록지',
      '간행물',
      '잡지',
      WORD('journal'),
      WORD('venue'),
      WORD('periodical'),
    ],
    volumeIssue: [
      '권\\s*[·,/]?\\s*호',
      '호수',
      WORD('volume(?:\\s*(?:and|&)\\s*issue)?'),
      WORD('issue'),
      WORD('vol\\.?'),
    ],
    publisher: ['발행\\s*기관', '발행처', '출판사', '출판처', '학회', '기관', WORD('publisher'), WORD('institution')],
    pages: ['쪽수', '페이지', '쪽', WORD('pages?'), WORD('pp\\.?')],
    department: ['학과', '전공', WORD('department')],
    genre: ['학위', WORD('degree')],
    doi: [WORD('doi')],
    originalFilename: [
      '원래\\s*파일\\s*이름',
      '원본\\s*파일\\s*이름',
      '원래\\s*파일명',
      '원본\\s*파일명',
      '파일명',
      WORD('original file\\s*name'),
      WORD('file\\s*name'),
    ],
  },
  report: {
    title: ['보고서\\s*제목', '보고서명', '제목', '서명', WORD('titles?')],
    publisher: ['조사\\s*기관', '발행\\s*기관', '발행처', '기관', WORD('publisher'), WORD('institution')],
    year: ['발행\\s*연도', '연도', '년도', WORD('years?')],
    siteName: ['조사\\s*대상지', '유적\\s*이름', '유적명', '유적', WORD('site\\s*name'), WORD('site')],
    permitNumber: ['허가\\s*번호', WORD('permit(?:\\s*number)?')],
    province: ['시\\s*·?\\s*도', '광역', WORD('province')],
    district: ['시\\s*·?\\s*군\\s*·?\\s*구', WORD('district')],
    submittedDate: ['제출\\s*일', '제출\\s*날짜', WORD('submitted(?:\\s*date)?')],
    sequenceNumber: ['순번', WORD('sequence(?:\\s*number)?')],
    attachmentTitle: ['첨부\\s*파일\\s*이름', '첨부\\s*이름', '첨부명', WORD('attachment(?:\\s*title)?')],
    originalFilename: ['원래\\s*파일\\s*이름', '원본\\s*파일명', '파일명', WORD('original file\\s*name')],
  },
};

/** 괄호 말 → 괄호. 겹낫표·겹꺾쇠를 먼저 본다 */
const BRACKETS: Array<[RegExp, Wrap]> = [
  [/겹\s*낫표|[『』]|double\s*corner/gi, 'double-corner'],
  [/낫표|[「」]|corner\s*brackets?/gi, 'single-corner'],
  [/겹\s*꺾쇠|[《》≪≫]|double\s*angle/gi, 'double-angle'],
  [/꺾쇠|[〈〉]|angle\s*brackets?/gi, 'angle'],
  [/따옴표|["“”]|\bquot(?:es?|ation\s*marks?)\b/gi, 'quotes'],
  [/괄호|[()]|\bparenthes[ie]s\b|\bparens?\b|\bbrackets?\b/gi, 'parens'],
];
const NO_BRACKET = /^\s*(?:은|는|을|를|이|가|도)?\s*(?:없이|빼고|빼|없는|말고|제외|생략)|^\s*(?:none)\b/i;
const NO_BRACKET_BEFORE = /(?:without|no)\s*$/i;
/** "괄호 안에 연도"처럼 뒤 필드를 감싸는 말 */
const WRAPS_NEXT = /^\s*(?:안에|속에|에\s*넣은|로\s*감싼|in\b)/;

const KOREAN_NUMBERS: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6 };
const ENGLISH_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

interface Mention {
  field: FieldKey;
  start: number;
  end: number;
}

function findMentions(text: string, side: Side): Mention[] {
  const taken: Array<[number, number]> = [];
  const mentions: Mention[] = [];
  const entries = Object.entries(SYNONYMS[side]) as Array<[FieldKey, string[]]>;
  // 긴 동의어부터 자리를 차지한다("출판연도"가 "출판"(발행처)·"연도"보다 먼저)
  const all = entries
    .flatMap(([field, words]) => words.map((word) => ({ field, re: new RegExp(word, 'gi'), length: word.length })))
    .sort((a, b) => b.length - a.length);
  for (const { field, re } of all) {
    for (const match of text.matchAll(re)) {
      const start = match.index as number;
      const end = start + match[0].length;
      if (taken.some(([s, e]) => start < e && end > s)) continue;
      taken.push([start, end]);
      mentions.push({ field, start, end });
    }
  }
  return mentions.sort((a, b) => a.start - b.start);
}

function maxAuthorsOf(text: string): number {
  const korean = text.match(/(\d+|한|두|세|네|다섯|여섯)\s*명\s*(?:까지|만)/);
  if (korean) return Number(korean[1]) || KOREAN_NUMBERS[korean[1] as string] || 0;
  if (/(?:첫|대표|제1)\s*(?:번째\s*)?저자\s*만/.test(text)) return 1;
  if (
    /\b(?:first|lead)\s+author\s+only\b|\bonly\s+the\s+first\s+author\b|et\s*al\.?\s+after\s+the\s+first\s+author/i.test(
      text,
    )
  )
    return 1;
  const english = text.match(/\b(?:at\s+most|up\s+to|first)\s+(\d+|one|two|three|four|five|six)\s+authors\b/i);
  if (english) return Number(english[1]) || ENGLISH_NUMBERS[(english[1] as string).toLowerCase()] || 0;
  return 0;
}

function localeOf(text: string): OutputLocaleId | null {
  if (/\benglish\s+(?:style|format)\b|\bet\s*al\b|영어\s*(?:양식|식|스타일)/i.test(text)) return 'en';
  if (/\bkorean\s+(?:style|format)\b|한국어\s*(?:양식|식|스타일)|한글\s*(?:양식|식)/i.test(text)) return 'ko';
  return null;
}

const SEPARATOR_ONLY = /^[\s,._\-–—/·|:;+~]+$/;
const BRACKET_CHARS = /[()「」『』〈〉《》≪≫"“”]/g;

function separatorBetween(text: string, left: Mention, right: Mention): string {
  const between = text.slice(left.end, right.start).replace(BRACKET_CHARS, '');
  if (between.trim() && SEPARATOR_ONLY.test(between) && between.length <= 20) {
    const compact = between.replace(/\s+/g, ' ');
    // "a,b"처럼 공백 없이 쓴 쉼표는 ", "로(파일 이름에서 읽기 좋게)
    return compact.trim() === ',' ? ', ' : compact;
  }
  return ', ';
}

/** 괄호 말을 가장 가까운 언급(같은 필드를 다시 부른 것 포함)에 붙여 필드마다의 괄호를 돌려준다 */
export function wrapsOf(text: string, mentions: Mention[]): Map<FieldKey, Wrap> {
  const wraps = new Map<FieldKey, Wrap>();
  const taken: Array<[number, number]> = [];
  for (const [pattern, wrap] of BRACKETS) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index as number;
      const end = start + match[0].length;
      // 이미 다른 괄호 말로 읽은 자리(겹낫표 안의 "낫표")와 필드 이름 안은 건너뛴다
      if (taken.some(([s, e]) => start < e && end > s)) continue;
      if (mentions.some((m) => start < m.end && end > m.start)) continue;
      taken.push([start, end]);
      const after = text.slice(end);
      const noneBefore = NO_BRACKET_BEFORE.test(text.slice(0, start));
      const none = NO_BRACKET.test(after) || noneBefore;
      let target: Mention | undefined;
      // "year in parentheses, title"은 쉼표 뒤 제목이 더 가까워도 연도를 감싼다.
      const previous = [...mentions].reverse().find((m) => m.end <= start);
      if (previous && (noneBefore || /^\s+in\s+$/i.test(text.slice(previous.end, start)))) target = previous;
      if (!target && WRAPS_NEXT.test(after)) target = mentions.find((m) => m.start >= end);
      if (!target) {
        let best = Infinity;
        for (const mention of mentions) {
          // 위에서 괄호 표현과 필드가 겹치는 경우를 제외했다.
          const distance = mention.end <= start ? start - mention.end : mention.start - end;
          if (distance < best) {
            best = distance;
            target = mention;
          }
        }
      }
      if (target && !wraps.has(target.field)) wraps.set(target.field, none ? 'none' : wrap);
    }
  }
  return wraps;
}

export interface ScannedPreset {
  tokens: Token[];
  locale: OutputLocaleId | null;
}

/** 문장에서 읽은 양식. 필드를 하나도 못 찾으면 null */
export function scanSentence(text: string, side: Side): ScannedPreset | null {
  const mentions = findMentions(text, side);
  // 같은 필드는 처음 나온 자리만
  const firsts = mentions.filter((m, i) => mentions.findIndex((other) => other.field === m.field) === i);
  if (!firsts.length) return null;
  const wraps = wrapsOf(text, mentions);
  const maxAuthors = maxAuthorsOf(text);
  const tokens: Token[] = [];
  firsts.forEach((mention, index) => {
    if (index > 0) tokens.push({ kind: 'text', text: separatorBetween(text, firsts[index - 1] as Mention, mention) });
    const options: FieldOptions = {};
    const wrap = wraps.get(mention.field);
    if (wrap) options.wrap = wrap;
    if (mention.field === 'authors' && maxAuthors > 0) options.maxAuthors = maxAuthors;
    tokens.push({ kind: 'field', field: mention.field, ...(Object.keys(options).length ? { options } : {}) });
  });
  return { tokens, locale: localeOf(text) };
}
