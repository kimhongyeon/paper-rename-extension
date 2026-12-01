// JSON-LD 파서 (PLAN.md 10.1, 4.2). legacy metadata에서 그대로 옮겼다(동작은 같다).
// 글 종류(ScholarlyArticle·Thesis …) 노드를 먼저, 그다음 사이트·사람 같은 종류가 아닌 노드를 본다. 값은 legacy 논문 메타데이터의 모양.
// JSON 값은 모양을 알 수 없어 이 파일은 any를 쓴다(읽는 쪽에서 typeof로 확인한다).
/* eslint-disable @typescript-eslint/no-explicit-any -- 위 이유 */
import { isUsableTitle, parsePages, parseYear, qAll, type ParentNodeLike } from '../text';
import { koTextRules } from '../../locale/ko/rules';
import type { TextRules } from '../text-rules';
import type { PaperFields } from './meta-tags';

export const NON_ARTICLE_LD_TYPES =
  /(?:^|\/)(?:WebSite|WebPageElement|Organization|CollegeOrUniversity|EducationalOrganization|Corporation|GovernmentOrganization|Person|BreadcrumbList|SearchAction|ImageObject|Periodical|PublicationIssue|PublicationVolume|SiteNavigationElement)$/i;
export const ARTICLE_LD_TYPES =
  /(?:^|\/)(?:ScholarlyArticle|Thesis|Article|NewsArticle|Report|TechArticle|MedicalScholarlyArticle|Book|Chapter|CreativeWork)$/i;

export function hasJsonLdFields(meta: PaperFields | null | undefined): boolean {
  return Boolean(
    meta &&
    (meta.titleMain || (Array.isArray(meta.authors) && meta.authors.length > 0) || meta.journalName || meta.year),
  );
}

export function jsonLdNodeTypes(obj: any): string[] {
  if (!obj || typeof obj !== 'object') return [];
  return []
    .concat(obj['@type'] || [])
    .map((t) => String(t || ''))
    .filter(Boolean);
}

function flattenJsonLdCandidates(node: any, output: any[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item) => flattenJsonLdCandidates(item, output));
    return;
  }
  if (Array.isArray(node['@graph'])) {
    flattenJsonLdCandidates(node['@graph'], output);
    return;
  }
  output.push(node);
}

export function extractFromJsonLdObject(obj: any, rules: TextRules = koTextRules): PaperFields | null {
  if (!obj) return null;
  if (Array.isArray(obj) || (obj['@graph'] && Array.isArray(obj['@graph']))) {
    const candidates: any[] = [];
    flattenJsonLdCandidates(obj, candidates);
    const preferred = candidates.filter((item) => jsonLdNodeTypes(item).some((t) => ARTICLE_LD_TYPES.test(t)));
    const fallback = candidates.filter((item) => {
      const types = jsonLdNodeTypes(item);
      return !preferred.includes(item) && (!types.length || !types.every((t) => NON_ARTICLE_LD_TYPES.test(t)));
    });
    for (const item of preferred.concat(fallback)) {
      const res = extractFromJsonLdObject(item, rules);
      if (hasJsonLdFields(res)) {
        return res;
      }
    }
    return null;
  }

  const types = jsonLdNodeTypes(obj);
  if (
    types.length &&
    types.every((t) => NON_ARTICLE_LD_TYPES.test(t)) &&
    !types.some((t) => ARTICLE_LD_TYPES.test(t))
  ) {
    return null;
  }

  const out: PaperFields = {};
  const headline = obj.headline || obj.name;
  if (headline && typeof headline === 'string' && isUsableTitle(headline)) {
    Object.assign(out, rules.splitTitle(headline));
  }

  const authors: string[] = [];
  const rawAuthor = obj.author;
  if (rawAuthor) {
    const authorList = Array.isArray(rawAuthor) ? rawAuthor : [rawAuthor];
    authorList.forEach((author) => {
      if (typeof author === 'string') {
        authors.push(author);
      } else if (author && typeof author === 'object') {
        if (typeof author.name === 'string') {
          authors.push(author.name);
        } else if (Array.isArray(author.name)) {
          author.name.forEach((n: unknown) => {
            if (typeof n === 'string') authors.push(n);
          });
        }
      }
    });
  }
  if (authors.length) {
    out.authors = rules.authorsFromList(authors);
  }

  const date = obj.datePublished || obj.dateCreated || obj.dateModified;
  if (date) {
    const year = parseYear(String(date));
    if (year) {
      out.year = year;
    }
  }

  const publisher = obj.publisher;
  if (publisher) {
    if (typeof publisher === 'string') {
      out.publisher = rules.cleanName(publisher);
    } else if (typeof publisher === 'object' && publisher.name) {
      out.publisher = rules.cleanName(publisher.name);
    }
  }

  const isPartOf = obj.isPartOf;
  if (isPartOf) {
    if (typeof isPartOf === 'string') {
      out.journalName = rules.cleanName(isPartOf);
    } else if (typeof isPartOf === 'object') {
      const partName = isPartOf.name || isPartOf.headline;
      if (partName) {
        out.journalName = rules.cleanName(partName);
      }
    }
  }

  const pageStart = obj.pageStart;
  const pageEnd = obj.pageEnd;
  if (pageStart) {
    out.pageFirst = String(pageStart).replace(/[^\d]/g, '');
  }
  if (pageEnd) {
    out.pageLast = String(pageEnd).replace(/[^\d]/g, '');
  }
  const pagination = obj.pagination;
  if (pagination && (!out.pageFirst || !out.pageLast)) {
    const pages = parsePages(String(pagination));
    if (pages.pageFirst) out.pageFirst = pages.pageFirst;
    if (pages.pageLast) out.pageLast = pages.pageLast;
  }

  return out;
}

export function parseJsonLd(doc: ParentNodeLike, rules: TextRules = koTextRules): PaperFields {
  const scripts = qAll(doc, "script[type='application/ld+json']");
  for (const script of scripts) {
    try {
      const text = script.textContent || (script as HTMLElement).innerText;
      if (!text) continue;
      const parsed = JSON.parse(text);
      const meta = extractFromJsonLdObject(parsed, rules);
      if (meta && hasJsonLdFields(meta)) {
        return meta;
      }
    } catch (_e) {
      // ignore
    }
  }
  return {};
}

/**
 * 논문 페이지 판정의 JSON-LD 경로 (4.3). legacy hasScholarlyMetadata에서 그대로 옮겼다: @type ScholarlyArticle 노드에
 * 제목(headline·name)과 저자가 있으면 참. @graph·배열도 본다. 제목이 쓸 만한지는 보지 않는다(legacy와 같다).
 */
export function hasScholarlyArticleJsonLd(doc: ParentNodeLike): boolean {
  const scholarly = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(scholarly);
    const types: unknown[] = [].concat(node['@type'] || []);
    if (
      types.some((type) => /(?:^|\/)ScholarlyArticle$/i.test(String(type))) &&
      (node.headline || node.name) &&
      node.author
    )
      return true;
    return Array.isArray(node['@graph']) && node['@graph'].some(scholarly);
  };
  return qAll(doc, 'script[type="application/ld+json"]').some((script) => {
    try {
      return scholarly(JSON.parse(script.textContent || ''));
    } catch (_error) {
      return false;
    }
  });
}
