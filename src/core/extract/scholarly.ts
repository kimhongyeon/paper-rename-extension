// 논문 페이지 판정 (PLAN.md 10.1, 4.1). 표준 추출기(citation_*·Dublin Core·JSON-LD 등)가 낸 서지로 판정한다:
// 제목 + 저자 + 식별 정보(학술지명·DOI·발행 연도 중 하나). legacy metadata의 hasScholarlyMetadata 중 메타 태그 경로와 같은 기준이다.
// 4.3: 페이지 판정 isScholarlyPage는 citation_*·Dublin Core 추출기의 결과 + JSON-LD ScholarlyArticle(제목·저자만, 제목 검사 없음) 경로다.
// Open Graph·일반 SEO 태그(author·date)는 블로그·뉴스에도 있어 보지 않는다(legacy와 같다). COinS도 보지 않는다(참고문헌 도구용
// 표시라 글 하나짜리 페이지가 아니어도 붙는다).
// 제목이 쓸 만한지(사이트 메뉴 문구가 아닌지)는 로케일 규칙이라(4.4) 부르는 쪽이 넘긴다.
import type { BibItem } from '../model/bib-item';
import { isUsableTitle, type ParentNodeLike } from './text';
import { runExtractors } from './pipeline';
import { dublinCoreExtractor, highwireExtractor } from './standard/extractors';
import { hasScholarlyArticleJsonLd } from './standard/json-ld';

export function hasScholarlyIdentity(item: BibItem, isUsableTitle: (title: string) => boolean = () => true): boolean {
  const title = (item.title || '').trim();
  const hasAuthor = Boolean(item.author && item.author.some((name) => name.literal || name.family || name.given));
  const hasIdentity = Boolean((item.containerTitle || '').trim() || (item.DOI || '').trim() || item.issued?.year);
  return Boolean(title) && hasAuthor && hasIdentity && isUsableTitle(title);
}

/** 주소로 알 수 없는 사이트(출판사·프록시)의 페이지가 논문 상세 페이지인가. legacy hasScholarlyMetadata를 대신한다(4.3). */
export function isScholarlyPage(document: ParentNodeLike | null | undefined): boolean {
  if (!document || typeof document.querySelector !== 'function') return false;
  const input = { document: document as Document, url: new URL('about:blank') };
  const { item } = runExtractors(input, [highwireExtractor, dublinCoreExtractor]);
  return hasScholarlyIdentity(item, isUsableTitle) || hasScholarlyArticleJsonLd(document);
}

// 일회성 팝업에서만 쓴다. 브라우저가 다른 출처의 contentDocument는 null로 가린다.
// 여러 논문이 있는 목록에서 어느 논문인지 추측하지 않는다.
export function singleScholarlyFrame(doc: Document): Document | null {
  let found: Document | null = null;
  for (const frame of doc.querySelectorAll('iframe')) {
    const child = frame.contentDocument;
    if (!child || !isScholarlyPage(child)) continue;
    if (found) return null;
    found = child;
  }
  return found;
}
