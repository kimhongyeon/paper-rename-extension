// 논문 페이지 판정 (PLAN.md 10.1, 4.1). 표준 추출기(citation_*·Dublin Core·JSON-LD 등)가 낸 서지로 판정한다:
// 제목 + 저자 + 식별 정보(학술지명·DOI·발행 연도 중 하나). legacy metadata의 hasScholarlyMetadata 중 메타 태그 경로와 같은 기준이다.
// legacy에는 JSON-LD ScholarlyArticle(제목·저자만, 제목 검사 없음) 경로가 하나 더 있다. 4.2에서 바꾸기 전에 두 판정을 모든 논문
// 픽스처에 돌려 달라지는 페이지를 기록하고, 필요하면 JSON-LD 추출기의 결과로 그 경로를 더한다.
// 제목이 쓸 만한지(사이트 메뉴 문구가 아닌지)는 로케일 규칙이라(4.4) 부르는 쪽이 넘긴다.
import type { BibItem } from '../model/bib-item';

export function hasScholarlyIdentity(item: BibItem, isUsableTitle: (title: string) => boolean = () => true): boolean {
  const title = (item.title || '').trim();
  const hasAuthor = Boolean(item.author && item.author.some((name) => name.literal || name.family || name.given));
  const hasIdentity = Boolean((item.containerTitle || '').trim() || (item.DOI || '').trim() || item.issued?.year);
  return Boolean(title) && hasAuthor && hasIdentity && isUsableTitle(title);
}
