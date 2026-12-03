// 추출 파이프라인의 형식 (PLAN.md 10.1, 4.1).
// 추출기 하나는 문서에서 한 가지 출처(citation_* 메타 태그, JSON-LD, 표 라벨 …)의 서지를 읽어 출처가 붙은 서지를 돌려준다.
// 여러 추출기의 결과는 실행 순서와 상관없이 core/model/merge의 순위로 합친다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import type { FieldSource, SourcedBibItem } from '../model/bib-item';

// 사이트 어댑터의 형식은 core/sites/adapter(4.5).
export type { SiteAdapter } from '../sites/adapter';
import type { SiteAdapter } from '../sites/adapter';

export interface ExtractInput {
  document: Document;
  url: URL;
  adapter?: SiteAdapter;
  /** 사용자가 학습시킨 이 사이트의 어댑터(5.5, user-adapter 출처) */
  userAdapter?: SiteAdapter;
  /** 페이지 글의 언어(core/extract/page-language). 없으면 추출기가 문서에서 정한다 */
  language?: string;
}

export interface Extractor {
  /** 이 추출기가 내는 값의 출처. 병합 순위가 여기서 정해진다 */
  id: FieldSource;
  /** 읽을 것이 없으면 null(또는 빈 객체) */
  extract(input: ExtractInput): SourcedBibItem | null;
}

/** 추출기 하나의 실행 결과(진단용) */
export interface ExtractorRun {
  id: FieldSource;
  /** 값을 낸 필드 이름 */
  fields: string[];
  /** 추출기가 예외를 던졌으면 그 메시지(다른 추출기는 계속 돈다) */
  error?: string;
}
