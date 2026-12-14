// 메타 태그 파서: citation_*(highwire), Dublin Core, Open Graph와 일반 SEO 태그 (PLAN.md 10.1, 4.2).
// legacy metadata의 parseGoogleScholarMetaTags(이름과 달리 citation_* 파서)와 parseUniversalMetaTags를 옮겼다.
// parseUniversalMetaTags는 출처마다 함수 하나로 나누고, 원래의 "앞 출처가 비운 칸만 다음 출처로 채우기"(citation → DC → OG → SEO)를
// fillEmptyFields로 다시 짰다(결과는 같다). 출처마다의 걸러내기도 그대로다: citation_title·og:title만 isUsableTitle로 거르고
// dc.title은 거르지 않는다, og:site_name이 없으면 citation_journal_title을 학술지로, DC.relation을 학술지로 읽는다.
// 4.4: 글자 규칙(괄호·대등제목·저자 나누기, og:site_name·meta[name=author]를 읽을지)은 rules로 받는다. 기본은 한국어 규칙(legacy가 부른다).
// 값은 legacy 논문 메타데이터의 모양(titleMain·authors[]·journalName …)으로 낸다. 추출기(출처가 붙은 서지)로 바꾸는 일은 extractors.ts.
import { cleanValue, isUsableTitle, metaContent, parseYear, qAll, type ParentNodeLike } from '../text';
import { koTextRules } from '../../locale/ko/rules';
import type { TextRules } from '../text-rules';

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

// 4.3: 메타 태그 이름은 사이트마다 대소문자가 다르다(citation_title·Citation_Title, DC.title·dc.Title·DCTERMS.title …).
// legacy 논문 페이지 판정은 [name="…" i]로 대소문자를 가리지 않았다. CSS의 i 플래그는 Chrome에서는 되지만 테스트용 DOM(happy-dom)은
// 무시해서, 이름(name, 없으면 property)을 코드에서 소문자로 견준다.
function metaKey(el: Element): string {
  return String(el.getAttribute('name') || el.getAttribute('property') || '').toLowerCase();
}

function metaElementsByName(doc: ParentNodeLike, names: readonly string[]): Element[] {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return qAll(doc, 'meta[name], meta[property]').filter((el) => wanted.has(metaKey(el)));
}

/** 이름 목록의 순서대로 처음 값이 있는 메타 태그(대소문자 무관, name·property) */
export function metaContentByName(doc: ParentNodeLike, names: readonly string[]): string {
  const elements = metaElementsByName(doc, names);
  for (const name of names) {
    for (const el of elements) {
      if (metaKey(el) !== name.toLowerCase()) continue;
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
export function parseHighwireMetaTags(doc: ParentNodeLike, rules: TextRules = koTextRules): PaperFields {
  const out: PaperFields = {};
  const title = metaContentByName(doc, ['citation_title']);
  if (title && isUsableTitle(title)) {
    Object.assign(out, rules.splitTitle(title));
  }
  const authors = authorsByName(doc, ['citation_author']);
  if (authors.length) {
    out.authors = rules.authorsFromList(authors);
  }
  const journal = metaContentByName(doc, ['citation_journal_title']);
  if (journal) {
    out.journalName = rules.cleanName(journal);
  }
  const publisher = metaContentByName(doc, ['citation_publisher']);
  if (publisher) {
    out.publisher = rules.cleanName(publisher);
  }
  // 4.11: 학위논문의 수여 기관(Highwire 규격. DSpace 등 기관 리포지터리가 낸다). 있으면 학위논문으로 본다(convert.looksLikeThesis).
  const institution = metaContentByName(doc, ['citation_dissertation_institution']);
  if (institution) {
    out.thesisInstitution = rules.cleanName(institution);
  }
  // D14(사용자 결정, 4.10c 뒤): 기술 보고서의 발간 기관(Highwire 규격. 헤리포 보고서가 낸다). 있으면 자료 유형을 보고서로 본다(extractors).
  const reportInstitution = metaContentByName(doc, ['citation_technical_report_institution']);
  if (reportInstitution) {
    out.reportInstitution = rules.cleanName(reportInstitution);
  }
  const date = metaContentByName(doc, ['citation_publication_date', 'citation_date']);
  if (date) {
    const year = parseYear(date);
    if (year) {
      out.year = year;
    }
  }
  const volume = metaContentByName(doc, ['citation_volume']);
  if (volume) {
    out.volume = volume;
  }
  const issue = metaContentByName(doc, ['citation_issue']);
  if (issue) {
    out.issue = issue;
  }
  const firstpage = metaContentByName(doc, ['citation_firstpage']);
  if (firstpage) {
    out.pageFirst = firstpage;
  }
  const lastpage = metaContentByName(doc, ['citation_lastpage']);
  if (lastpage) {
    out.pageLast = lastpage;
  }
  return out;
}

/** Dublin Core 메타 태그(DC.*) */
export function parseDublinCoreMetaTags(doc: ParentNodeLike, rules: TextRules = koTextRules): PaperFields {
  const out: PaperFields = {};
  // 4.3: 이름의 대소문자를 가리지 않고 DCTERMS(dcterms.*)도 읽는다(논문 페이지 판정이 legacy처럼 이 둘을 보도록).
  const dcTitle = metaContentByName(doc, ['dc.title', 'dcterms.title']);
  if (dcTitle) {
    Object.assign(out, rules.splitTitle(dcTitle));
  }
  const dcAuthors = authorsByName(doc, ['dc.creator', 'dc.author', 'dcterms.creator']);
  if (dcAuthors.length) {
    out.authors = rules.authorsFromList(dcAuthors);
  }
  const dcPublisher = metaContentByName(doc, ['dc.publisher', 'dcterms.publisher']);
  if (dcPublisher) {
    out.publisher = rules.cleanName(dcPublisher);
  }
  const dcDate = metaContentByName(doc, ['dc.date', 'dc.issued', 'dcterms.issued', 'dcterms.date']);
  if (dcDate) {
    const year = parseYear(dcDate);
    if (year) {
      out.year = year;
    }
  }
  // 4.11: 기관 리포지터리(EPrints)는 DC.relation에 그 화면의 주소를 적는다. 주소는 학술지명이 아니다(파일명에 주소가 들어갔다).
  const article = metaContentByName(doc, ['eprints.type']).toLowerCase() === 'article';
  const dcJournal = metaContentByName(doc, article ? ['eprints.publication', 'dc.relation'] : ['dc.relation']);
  if (article) {
    const volume = metaContentByName(doc, ['eprints.volume']);
    const issue = metaContentByName(doc, ['eprints.number']);
    if (volume) out.volume = volume;
    if (issue) out.issue = issue;
  }
  if (dcJournal && !/^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|www\.)/i.test(dcJournal)) {
    out.journalName = rules.cleanName(dcJournal);
  }
  return out;
}

/** Open Graph·article:* 태그, 그다음 일반 SEO 태그(author·publisher·date). SEO 태그는 OG가 비운 칸만 채운다. */
export function parseOpenGraphMetaTags(doc: ParentNodeLike, rules: TextRules = koTextRules): PaperFields {
  const og: PaperFields = {};
  const ogTitle = metaContent(doc, ["meta[property='og:title']", "meta[name='twitter:title']"]);
  if (ogTitle && isUsableTitle(ogTitle)) {
    Object.assign(og, rules.splitTitle(ogTitle));
  }
  // og:site_name은 사이트 이름이다. 한국어 규칙만 학술지로 읽는다(legacy). 학술지명은 citation_journal_title이 낸다(highwire).
  const ogSiteName = rules.siteNameAsJournal
    ? metaContent(doc, ["meta[property='og:site_name']", "meta[name='citation_journal_title']"])
    : '';
  if (ogSiteName) {
    og.journalName = rules.cleanName(ogSiteName);
  }
  const ogPublisher = metaContent(doc, ["meta[property='article:publisher']", "meta[property='og:publisher']"]);
  if (ogPublisher) {
    og.publisher = rules.cleanName(ogPublisher);
  }
  // meta[name=author]는 페이지 작성자(사이트·편집부)일 때가 많다. 한국어 규칙만 저자로 읽는다(legacy).
  const ogAuthor = metaContent(
    doc,
    rules.metaAuthor
      ? ["meta[property='article:author']", "meta[name='author']", "meta[property='og:author']"]
      : ["meta[property='article:author']", "meta[property='og:author']"],
  );
  if (ogAuthor) {
    og.authors = rules.splitAuthors(ogAuthor);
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
  const stdAuthor = rules.metaAuthor ? metaContent(doc, ["meta[name='author']", "meta[name='creator']"]) : '';
  if (stdAuthor) {
    seo.authors = rules.splitAuthors(stdAuthor);
  }
  const stdPublisher = metaContent(doc, ["meta[name='publisher']"]);
  if (stdPublisher) {
    seo.publisher = rules.cleanName(stdPublisher);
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
