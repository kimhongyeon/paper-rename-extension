// DOI 찾기 (PLAN.md 10.1, 4.2). legacy metadata에서 그대로 옮겼다(동작은 같다).
// 메타 태그(citation_doi·dc.identifier 등)를 먼저, 없으면 doi.org 링크와 본문 글자에서 찾는다.
import { metaContent, type ParentNodeLike } from '../ko-text';

export function normalizeDoi(value: unknown): string {
  const text = String(value || '').trim();
  // https://doi.org/10.xxxx/yyy, doi:10.xxxx/yyy, 10.xxxx/yyy 모두 받는다.
  const match = text.match(/\b(10\.\d{4,9}\/[^\s"'<>]+)/i);
  if (!match) {
    return '';
  }
  return (match[1] as string).replace(/[.,;)\]]+$/, '');
}

export function findDoi(doc: ParentNodeLike): string {
  if (!doc) {
    return '';
  }
  const fromMeta = metaContent(doc, [
    "meta[name='citation_doi']",
    "meta[property='citation_doi']",
    "meta[name='DC.Identifier.DOI']",
    "meta[name='dc.identifier']",
    "meta[name='doi']",
  ]);
  const metaDoi = normalizeDoi(fromMeta);
  if (metaDoi) {
    return metaDoi;
  }
  try {
    const link = doc.querySelector && doc.querySelector("a[href*='doi.org/10.']");
    const linkDoi = normalizeDoi(link && link.getAttribute('href'));
    if (linkDoi) {
      return linkDoi;
    }
  } catch (_error) {
    // 셀렉터 미지원 문서
  }
  return '';
}
