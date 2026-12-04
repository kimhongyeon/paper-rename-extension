// 문서 한 장 → 논문 서지(콘텐츠 스크립트가 부른다). 4.3(PLAN.md 10.1): 출처 판정·첫 화면/목록 화면 거르기·빈 서지·정리(normalizeMetadata)
// 사이에서 추출 파이프라인(core/extract/paper, 출처 순위 병합)이 돈다. 원본: legacy metadata의 extractFromDocumentPipeline(4.14에 옮김, 본문 그대로).
import { PAPER_SOURCES } from '../config/sources';
import { toPaperMetadata } from '../model/convert';
import { findAdapter } from '../sites/adapter-match';
import { builtinAdapters } from '../sites/adapters';
import { pageUserAdapter } from '../sites/user-adapter-store';
import { detectSource, detectSourceFromDocument, isAcademicListPage, isAcademicMainPage } from '../sites/paper-source';
import { englishParallel } from './english-parallel';
import { extractPaper } from './paper';
import { blankMetadata, normalizeMetadata, type PaperMetadata } from './paper-metadata';
import { isScholarlyPage } from './scholarly';

export function extractPaperMetadata(doc: Document | null | undefined, url?: string): PaperMetadata {
  const pageUrl = url || (globalThis.location && globalThis.location.href) || '';
  let source = detectSource(pageUrl);
  if (source === PAPER_SOURCES.UNKNOWN && doc) {
    source = detectSourceFromDocument(doc, pageUrl);
  }
  const meta = blankMetadata(source, pageUrl);
  if (!doc) {
    return meta;
  }
  if ((isAcademicMainPage(pageUrl) && !isScholarlyPage(doc)) || isAcademicListPage(pageUrl, source)) {
    return meta;
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(pageUrl);
  } catch {
    parsedUrl = new URL('about:blank');
  }
  // 4.5: 사이트 어댑터를 넘긴다. 출처를 알면 그 이름의 어댑터, 모르면 주소·등록 도메인으로 찾는다.
  // 문서 흔적은 위 detectSourceFromDocument가 이미 봤으므로 다시 보지 않는다(같은 판정이다, tests/unit/sites/adapter-match).
  const adapter =
    source !== PAPER_SOURCES.UNKNOWN
      ? builtinAdapters().find((candidate) => candidate.spec.legacySource === source)
      : findAdapter(pageUrl);
  // 5.5: 사용자가 학습시킨 이 호스트의 어댑터(콘텐츠 스크립트가 백그라운드에서 받아 둔 것)
  const userAdapter = pageUserAdapter(pageUrl);
  const result = extractPaper(
    { document: doc, url: parsedUrl, adapter: adapter && adapter.spec, ...(userAdapter ? { userAdapter } : {}) },
    source,
  );
  const normalized = normalizeMetadata(Object.assign(meta, toPaperMetadata(result.item)));
  // 5.7: 한국어 논문에 함께 적힌 영어 서지(영어 인용문용, 다운로드 이름에는 쓰지 않는다)
  return Object.assign(normalized, englishParallel(doc, normalized));
}
