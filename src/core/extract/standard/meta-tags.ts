// 메타 태그 파서: citation_*(highwire), Dublin Core, Open Graph와 일반 SEO 태그 (PLAN.md 10.1, 4.2).
// legacy metadata의 parseGoogleScholarMetaTags(이름과 달리 citation_* 파서)와 parseUniversalMetaTags를 옮겼다.
// parseUniversalMetaTags는 출처마다 함수 하나로 나누고, 원래의 "앞 출처가 비운 칸만 다음 출처로 채우기"(citation → DC → OG → SEO)를
// fillEmptyFields로 다시 짰다(결과는 같다). 출처마다의 걸러내기도 그대로다: citation_title·og:title만 isUsableTitle로 거르고
// dc.title은 거르지 않는다, og:site_name이 없으면 citation_journal_title을 학술지로, DC.relation을 학술지로 읽는다.
// 값은 legacy 논문 메타데이터의 모양(titleMain·authors[]·journalName …)으로 낸다. 추출기(출처가 붙은 서지)로 바꾸는 일은 extractors.ts.
import {
  cleanValue,
  isUsableTitle,
  metaContent,
  parseYear,
  qAll,
  removeNonKoreanParen,
  splitAuthors,
  splitTitle,
  type ParentNodeLike,
} from '../ko-text';

/** legacy 논문 메타데이터의 칸(일부) */
export interface PaperFields {
  titleMain?: string;
  titleSub?: string;
  authors?: string[];
  journalName?: string;
  publisher?: string;
  year?: string;
  volume?: string;
  issue?: string;
  pageFirst?: string;
  pageLast?: string;
  doi?: string;
  [key: string]: unknown;
}

function authorsFrom(doc: ParentNodeLike, selector: string): string[] {
  return qAll(doc, selector)
    .map((el) => cleanValue(el && el.getAttribute && el.getAttribute('content')))
    .filter(Boolean);
}

// 4.3: Dublin Core 이름은 사이트마다 대소문자가 다르다(DC.title·dc.Title·DCTERMS.title …). CSS의 [name='…' i]는 Chrome에서는 되지만
// 테스트용 DOM(happy-dom)에서는 대소문자를 가린다. 그래서 이름을 소문자로 견준다.
function metaElementsByName(doc: ParentNodeLike, names: readonly string[]): Element[] {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return qAll(doc, 'meta[name]').filter((el) => wanted.has(String(el.getAttribute('name') || '').toLowerCase()));
}

/** 이름 목록의 순서대로 처음 값이 있는 메타 태그 */
function metaContentByName(doc: ParentNodeLike, names: readonly string[]): string {
  const elements = metaElementsByName(doc, names);
  for (const name of names) {
    for (const el of elements) {
      if (String(el.getAttribute('name') || '').toLowerCase() !== name.toLowerCase()) continue;
      const value = cleanValue(el.getAttribute('content'));
      if (value) return value;
    }
  }
  return '';
}

function authorsByName(doc: ParentNodeLike, names: readonly string[]): string[] {
  return metaElementsByName(doc, names)
    .map((el) => cleanValue(el.getAttribute('content')))
    .filter(Boolean);
}

/** citation_* 메타 태그 */
export function parseHighwireMetaTags(doc: ParentNodeLike): PaperFields {
  const out: PaperFields = {};
  const title = metaContent(doc, ["meta[name='citation_title']", "meta[property='citation_title']"]);
  if (title && isUsableTitle(title)) {
    Object.assign(out, splitTitle(title));
  }
  const authors = authorsFrom(doc, "meta[name='citation_author'], meta[property='citation_author']");
  if (authors.length) {
    out.authors = splitAuthors(authors.join(';'));
  }
  const journal = metaContent(doc, ["meta[name='citation_journal_title']", "meta[property='citation_journal_title']"]);
  if (journal) {
    out.journalName = removeNonKoreanParen(journal);
  }
  const publisher = metaContent(doc, ["meta[name='citation_publisher']", "meta[property='citation_publisher']"]);
  if (publisher) {
    out.publisher = removeNonKoreanParen(publisher);
  }
  const date = metaContent(doc, [
    "meta[name='citation_publication_date']",
    "meta[property='citation_publication_date']",
    "meta[name='citation_date']",
  ]);
  if (date) {
    const year = parseYear(date);
    if (year) {
      out.year = year;
    }
  }
  const volume = metaContent(doc, ["meta[name='citation_volume']", "meta[property='citation_volume']"]);
  if (volume) {
    out.volume = volume;
  }
  const issue = metaContent(doc, ["meta[name='citation_issue']", "meta[property='citation_issue']"]);
  if (issue) {
    out.issue = issue;
  }
  const firstpage = metaContent(doc, ["meta[name='citation_firstpage']", "meta[property='citation_firstpage']"]);
  if (firstpage) {
    out.pageFirst = firstpage;
  }
  const lastpage = metaContent(doc, ["meta[name='citation_lastpage']", "meta[property='citation_lastpage']"]);
  if (lastpage) {
    out.pageLast = lastpage;
  }
  return out;
}

/** Dublin Core 메타 태그(DC.*) */
export function parseDublinCoreMetaTags(doc: ParentNodeLike): PaperFields {
  const out: PaperFields = {};
  // 4.3: 이름의 대소문자를 가리지 않고 DCTERMS(dcterms.*)도 읽는다(논문 페이지 판정이 legacy처럼 이 둘을 보도록).
  const dcTitle = metaContentByName(doc, ['dc.title', 'dcterms.title']);
  if (dcTitle) {
    Object.assign(out, splitTitle(dcTitle));
  }
  const dcAuthors = authorsByName(doc, ['dc.creator', 'dc.author', 'dcterms.creator']);
  if (dcAuthors.length) {
    out.authors = splitAuthors(dcAuthors.join(';'));
  }
  const dcPublisher = metaContentByName(doc, ['dc.publisher', 'dcterms.publisher']);
  if (dcPublisher) {
    out.publisher = removeNonKoreanParen(dcPublisher);
  }
  const dcDate = metaContentByName(doc, ['dc.date', 'dc.issued', 'dcterms.issued', 'dcterms.date']);
  if (dcDate) {
    const year = parseYear(dcDate);
    if (year) {
      out.year = year;
    }
  }
  const dcJournal = metaContentByName(doc, ['dc.relation']);
  if (dcJournal) {
    out.journalName = removeNonKoreanParen(dcJournal);
  }
  return out;
}

/** Open Graph·article:* 태그, 그다음 일반 SEO 태그(author·publisher·date). SEO 태그는 OG가 비운 칸만 채운다. */
export function parseOpenGraphMetaTags(doc: ParentNodeLike): PaperFields {
  const og: PaperFields = {};
  const ogTitle = metaContent(doc, ["meta[property='og:title']", "meta[name='twitter:title']"]);
  if (ogTitle && isUsableTitle(ogTitle)) {
    Object.assign(og, splitTitle(ogTitle));
  }
  const ogSiteName = metaContent(doc, ["meta[property='og:site_name']", "meta[name='citation_journal_title']"]);
  if (ogSiteName) {
    og.journalName = removeNonKoreanParen(ogSiteName);
  }
  const ogPublisher = metaContent(doc, ["meta[property='article:publisher']", "meta[property='og:publisher']"]);
  if (ogPublisher) {
    og.publisher = removeNonKoreanParen(ogPublisher);
  }
  const ogAuthor = metaContent(doc, [
    "meta[property='article:author']",
    "meta[name='author']",
    "meta[property='og:author']",
  ]);
  if (ogAuthor) {
    og.authors = splitAuthors(ogAuthor);
  }
  const ogDate = metaContent(doc, [
    "meta[property='article:published_time']",
    "meta[property='article:modified_time']",
    "meta[name='pubdate']",
    "meta[name='publish_date']",
  ]);
  if (ogDate) {
    const year = parseYear(ogDate);
    if (year) {
      og.year = year;
    }
  }
  // 일반 SEO 메타 태그 폴백(copyright는 기관명이 저자로 오인되므로 제외)
  const seo: PaperFields = {};
  const stdAuthor = metaContent(doc, ["meta[name='author']", "meta[name='creator']"]);
  if (stdAuthor) {
    seo.authors = splitAuthors(stdAuthor);
  }
  const stdPublisher = metaContent(doc, ["meta[name='publisher']"]);
  if (stdPublisher) {
    seo.publisher = removeNonKoreanParen(stdPublisher);
  }
  const stdDate = metaContent(doc, ["meta[name='pubdate']", "meta[name='publish_date']", "meta[name='date']"]);
  if (stdDate) {
    const year = parseYear(stdDate);
    if (year) {
      seo.year = year;
    }
  }
  return fillEmptyFields(og, seo);
}

/**
 * extra의 값을 base가 비운 칸에만 넣은 사본(legacy parseUniversalMetaTags의 규칙).
 * 제목·부제는 한 묶음으로 옮긴다. 저자는 목록이 비었을 때, 그 밖은 값이 거짓(빈 문자열 등)일 때 채운다.
 */
export function fillEmptyFields(base: PaperFields, extra: PaperFields): PaperFields {
  const out: PaperFields = { ...base };
  for (const key of Object.keys(extra)) {
    if (key === 'titleSub') continue;
    if (key === 'titleMain') {
      if (!out.titleMain) {
        out.titleMain = extra.titleMain;
        if ('titleSub' in extra) out.titleSub = extra.titleSub;
      }
      continue;
    }
    if (key === 'authors') {
      if (!out.authors || out.authors.length === 0) out.authors = extra.authors;
      continue;
    }
    if (!out[key]) out[key] = extra[key];
  }
  return out;
}

/** citation_* → Dublin Core → Open Graph → SEO 순으로 비운 칸만 채운다(legacy parseUniversalMetaTags) */
export function parseUniversalMetaTags(doc: ParentNodeLike): PaperFields {
  return fillEmptyFields(
    fillEmptyFields(parseHighwireMetaTags(doc), parseDublinCoreMetaTags(doc)),
    parseOpenGraphMetaTags(doc),
  );
}
