// 사이트 코드 모듈 (PLAN.md 10.1·10.3, 4.3·4.6): KCI 상세 화면(kci-dom)·KCI 인용 문구(kci-citation)·dCollection 상세 화면(dcollection-dom).
// legacy metadata의 parseKciDom·parseKciCitationText·parseDcollectionDom을 그대로 옮겼다(동작은 같다). 파이프라인에서는
// 'site-adapter' 출처 하나로 돌고, 어댑터의 modules가 고른다(core/extract/paper).
// 4.6 결정: 선언형 fields로 바꾸지 않았다. KCI 저자의 "한글 /Romanized" 떼기, 권호·쪽 글의 해석, dCollection의 라벨 목록(.eleName·.eleMeta)은
// 선택자만으로 쓸 수 없는 절차라 형식이 정한 대로 이름 있는 코드 모듈로 둔다.
// 모양이 정해지지 않은 필드 묶음을 다뤄 이 파일은 any를 쓴다.
/* eslint-disable @typescript-eslint/no-explicit-any -- 위 이유 */
import {
  cleanLabel,
  cleanValue,
  firstText,
  isUsableTitle,
  parsePages,
  parseVolumeIssue,
  parseYear,
  q,
  qAll,
  textOf,
  type ParentNodeLike,
} from '../text';
import { removeNonKoreanParen, splitAuthors, splitTitle } from '../../locale/ko/text';
import type { PaperFields } from '../standard/meta-tags';
import { applyFactsToMetadata, FACTS_MAX_VALUE_LENGTH, type TableFacts } from '../heuristic/table-labels';

const SOURCES = { DCOLLECTION: 'dCollection' };

export function parseDcollectionVolumeLine(value: unknown): PaperFields {
  const text = cleanValue(value);
  if (!text) {
    return {};
  }
  const out: any = {};
  const parts = text
    .split(/\s*,\s*/)
    .map(cleanValue)
    .filter(Boolean);
  const journal = parts.find(
    (part) => part && !parseYear(part) && !/(?:Vol\.|No\.|[0-9]+\s*[-~]\s*[0-9]+)/i.test(part),
  );
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }
  const year = parseYear(text);
  if (year) {
    out.year = year;
  }
  Object.assign(out, parseVolumeIssue(text));
  Object.assign(out, parsePages(text));
  return out;
}

export function parseKciVolumeText(value: unknown): PaperFields {
  const text = cleanValue(value);
  const out: any = Object.assign({}, parseVolumeIssue(text), parsePages(text));
  const year = parseYear(text);
  if (year) {
    out.year = year;
  }
  return out;
}

export function parseKciDom(doc: ParentNodeLike): PaperFields {
  const out: any = {};
  const title = firstText(doc, [
    '#artiTitle',
    "[id='artiTitle']",
    '.article-title',
    "meta[name='citation_title']",
    "meta[property='citation_title']",
  ]);
  if (isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }

  const authorText = qAll(doc, ".author a, .author, [class*='author'] a")
    // 저자 링크와 각주를 함께 읽으면 로마자 이름 끝에 소속 번호가 붙는다.
    .filter((el) => !el.querySelector?.('a + sup') || !el.querySelector('a')?.textContent?.includes('/'))
    .map(textOf)
    // KCI 형식 "타케우치 칸타 /Takeuchi Kanta"의 로마자 표기는 별도 저자로 섞이므로
    // 한국어 표기가 있는 경우 앞부분만 남긴다.
    .map((text) => {
      const slashParts = String(text || '').split(/\s*\/\s*/);
      if (
        slashParts.length > 1 &&
        /[가-힣]/.test(slashParts[0] as string) &&
        /^[A-Za-z\s.,'-]+$/.test(slashParts[1] || '')
      ) {
        return slashParts[0];
      }
      return text;
    })
    .filter(Boolean)
    .join(';');
  const authors = splitAuthors(authorText);
  if (authors.length) {
    out.authors = authors;
  }

  const journal = firstText(doc, [
    '.journalInfo .jounal a',
    '.journalInfo .journal a',
    ".journalInfo [class*='jounal'] a",
    ".journalInfo [class*='journal'] a",
    "meta[name='citation_journal_title']",
  ]);
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }

  const volText = firstText(doc, ['.journalInfo .vol', ".journalInfo [class*='vol']", '.journalInfo']);
  Object.assign(out, parseKciVolumeText(volText));

  const publisher = firstText(doc, [
    '.journalInfo .pub a',
    ".journalInfo [class*='pub'] a",
    "meta[name='citation_publisher']",
  ]);
  if (publisher) {
    out.publisher = removeNonKoreanParen(publisher);
  }

  return out;
}

export function parseDcollectionDom(doc: ParentNodeLike): PaperFields {
  const out: any = { source: SOURCES.DCOLLECTION };
  const title = firstText(doc, ['.bookBriefInfo .bookTit', '.bookTit']);
  if (isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }

  const authorText = qAll(doc, '.bookBriefInfo .writer a, .related .writer a').map(textOf).filter(Boolean).join(';');
  const authors = splitAuthors(authorText || firstText(doc, ['.bookBriefInfo .writer', '.related .writer']));
  if (authors.length) {
    out.authors = authors;
  }

  Object.assign(out, parseDcollectionVolumeLine(firstText(doc, ['.bookBriefInfo .volume', '.related .volume'])));

  const facts: TableFacts = {};
  qAll(doc, '.bookDetailInfo li, .detailArea li').forEach((item) => {
    const label = cleanLabel(textOf(q(item, '.eleName')));
    const value = textOf(q(item, '.eleMeta'));
    if (label && value && value.length <= FACTS_MAX_VALUE_LENGTH && !facts[label]) {
      facts[label] = value;
    }
  });
  return applyFactsToMetadata(out, facts);
}

export function parseKciCitationText(text: unknown): PaperFields {
  const source = String(text || '');
  const out: any = {};
  const bib = {
    author: source.match(/author=\{([^}]+)\}/i),
    title: source.match(/title=\{([^}]+)\}/i),
    journal: source.match(/journal=\{([^}]+)\}/i),
    year: source.match(/year=\{([^}]+)\}/i),
    number: source.match(/number=\{([^}]+)\}/i),
    pages: source.match(/pages=\{([^}]+)\}/i),
  };
  if (bib.author) {
    out.authors = splitAuthors(bib.author[1]);
  }
  if (bib.title) {
    Object.assign(out, splitTitle(bib.title[1]));
  }
  if (bib.journal) {
    out.journalName = cleanValue(bib.journal[1]);
  }
  if (bib.year) {
    out.year = parseYear(bib.year[1]);
  }
  if (bib.number) {
    out.issue = cleanValue(bib.number[1]);
  }
  if (bib.pages) {
    Object.assign(out, parsePages(bib.pages[1]));
  }

  const risMap: Array<[string, RegExp]> = [
    ['authors', /(?:^|\n)AU\s*-\s*([^\n<]+)/i],
    ['title', /(?:^|\n)TI\s*-\s*([^\n<]+)/i],
    ['journalName', /(?:^|\n)(?:T2|JO)\s*-\s*([^\n<]+)/i],
    ['year', /(?:^|\n)PY\s*-\s*([^\n<]+)/i],
    ['issue', /(?:^|\n)IS\s*-\s*([^\n<]+)/i],
    ['publisher', /(?:^|\n)PB\s*-\s*([^\n<]+)/i],
    ['pageFirst', /(?:^|\n)SP\s*-\s*([^\n<]+)/i],
    ['pageLast', /(?:^|\n)EP\s*-\s*([^\n<]+)/i],
  ];
  risMap.forEach(([key, pattern]) => {
    const match = source.match(pattern);
    if (!match || out[key]) {
      return;
    }
    const value = cleanValue(match[1]);
    if (key === 'authors') {
      out.authors = splitAuthors(value);
    } else if (key === 'title') {
      Object.assign(out, splitTitle(value));
    } else if (key === 'year') {
      out.year = parseYear(value);
    } else {
      out[key] = value;
    }
  });

  const info = source.match(/(\d{4}),\s*vol\.,\s*no\.([0-9A-Za-z가-힣.-]+),\s*pp\.\s*([0-9]+)\s*-\s*([0-9]+)/i);
  if (info) {
    out.year = out.year || info[1];
    out.issue = out.issue || info[2];
    out.pageFirst = out.pageFirst || info[3];
    out.pageLast = out.pageLast || info[4];
  }
  const publisher = source.match(
    /발행기관\s*:\s*(.+?)(?=\s*(?:이\s*기관|연구분야|저자|초록|키워드|학술지명|발행년도|페이지|권호|원문|PDF\s*(?:다운로드|내려받기)|피인용|참고문헌|목차|음성|$))/i,
  );
  if (publisher && !out.publisher) {
    const val = cleanValue(publisher[1]);
    if (val.length <= 100) {
      out.publisher = val;
    }
  }
  return out;
}
