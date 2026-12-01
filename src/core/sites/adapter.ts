// 선언형 사이트 어댑터의 형식 (PLAN.md 10.3, 4.5).
// 어댑터는 데이터다: JSON으로 그대로 옮길 수 있는 값만 담는다(함수·RegExp·eval 없음). 5.5에서 LLM이 만드는 것도 이 형식이다.
// 정규식은 문자열로 적고 로더(adapter-compile)가 허용한 플래그·길이 안에서만 컴파일한다.
// 절차가 필요한 사이트(KCI 인용 문구, e-minwon 순차 다운로드 …)는 코드를 담지 않고 이름(module)으로 확장의 코드 모듈을 고른다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.

/**
 * 정규식 하나. 문자열이면 대소문자를 가리지 않는다(플래그 'i').
 * 대소문자를 가려야 하면 { re, flags: '' }로 적는다(불투명 프록시의 경로 지문 등).
 */
export type PatternSpec = string | { re: string; flags?: string };

/** 주소 조건. 적은 칸은 모두 맞아야 한다. 경로는 소문자로 바꾸지 않고 본다(대소문자는 패턴의 플래그로). */
export interface UrlRule {
  /** 호스트(프록시를 풀고 '-'를 '.'로 바꾼 호스트)에 맞을 패턴 */
  host?: PatternSpec;
  /** 경로에 맞을 패턴 */
  path?: PatternSpec;
  /** 경로가 이 중 하나와 같은가(소문자로 견준다. legacy 첫 화면 판정과 같다) */
  pathIs?: string[];
  /** 주소에 있어야 하는 쿼리 이름 */
  query?: string[];
}

/** 어댑터가 쓸 수 있는 서지 칸(BibItem의 칸 이름, 연도는 year) */
export type AdapterField =
  | 'title'
  | 'subtitle'
  | 'author'
  | 'containerTitle'
  | 'volume'
  | 'issue'
  | 'page'
  | 'publisher'
  | 'year'
  | 'DOI'
  | 'genre'
  | 'department'
  | 'permitNumber'
  | 'siteName'
  | 'province'
  | 'district'
  | 'submittedDate';

/** 칸 하나를 문서에서 읽는 규칙. 앞의 규칙이 값을 내면 뒤는 보지 않는다. */
export interface FieldRule {
  /** CSS 선택자. 잘못된 선택자는 값이 없는 것으로 본다 */
  selector: string;
  /** 글자 대신 읽을 속성(content, href …) */
  attr?: string;
  /** 읽은 글자에서 이 패턴의 첫 묶음(없으면 전체 일치)만 쓴다 */
  pattern?: PatternSpec;
  /** 읽은 글자에서 지울 패턴(사이트 이름 꼬리표 " - RISS" 등) */
  strip?: PatternSpec[];
  /** 선택자에 맞는 요소 모두를 ';'로 이어 읽는다(저자 목록) */
  all?: boolean;
}

/** 다운로드 컨트롤 판정 하나 */
export interface ControlRule {
  /** 컨트롤 요소의 CSS 선택자 */
  selector?: string;
  /** onclick·href에서 부르는 함수 이름(fn_getDownLode 등). 인수는 위치로 읽는다 */
  call?: string;
  /** call의 인수 위치: 주소·파일명 */
  args?: { url?: number; filename?: number };
  /** 컨트롤의 글자에 맞을 패턴 */
  text?: PatternSpec;
  /** 컨트롤의 글자에 맞으면 다운로드 컨트롤이 아니다("마이 페이지" 등, legacy iha·디지털 국가유산 판정) */
  notText?: PatternSpec;
}

/** 확장에 들어 있는 코드 모듈의 이름. 어댑터는 이 이름으로만 코드를 고른다 */
export const ADAPTER_MODULES = [
  'kci-citation',
  'kci-dom',
  'dcollection-dom',
  'scholar-row',
  'result-text',
  'eminwon-queue',
  'raon-uploader',
] as const;
export type AdapterModule = (typeof ADAPTER_MODULES)[number];

export interface SiteAdapter {
  /** 레지스트리(core/sites/registry)의 사이트 id와 같다 */
  id: string;
  kind: 'paper' | 'report';
  /** 이 도메인과 하위 도메인(HTTPS). 내장 어댑터는 레지스트리에서 받는다 */
  domains: string[];
  /** 사이트 글의 언어(BCP 47). 추출 글자 규칙을 고른다(4.4) */
  language?: string;
  /**
   * legacy 출처 이름('RISS', '교보 스콜라' …). 4.14까지 임시: 저장된 컨텍스트·정리 단계·백그라운드가 이 글자를 견준다.
   * 없으면 legacy에서도 'unknown'이던 사이트다.
   */
  legacySource?: string;
  /**
   * 어느 사이트의 화면인지 알아보는 규칙(프록시 포함).
   * - urls: 주소로(프록시를 푼 주소). 하나라도 맞으면 이 사이트다. 등록 도메인과 별개로 느슨하게 맞춘다(학교 프록시 호스트).
   * - paths·titles: 주소로 알 수 없는 불투명 프록시에서 문서의 흔적으로(경로 지문, 문서 제목·사이트 이름).
   */
  match?: { urls?: UrlRule[]; paths?: PatternSpec[]; titles?: PatternSpec[] };
  /** 화면 종류. main은 첫 화면(서지를 읽지 않는다), list는 목록 화면(행 단위로만 읽는다) */
  pages?: { main?: UrlRule[]; list?: UrlRule[]; detail?: UrlRule[]; viewer?: UrlRule[]; ignore?: UrlRule[] };
  /**
   * 휴리스틱 제목 후보의 선택자(heuristic 출처, 순위 30). 4.6에서 더했다: fields(site-adapter, 순위 80)에 두면 화면의
   * h3·.title이 출판사의 citation_title(70)을 이긴다. 순서는 legacy extractTitle과 같다(이 선택자 → og:title·meta title →
   * 이 중 h1~h3 → 문서 제목). 'meta…'로 시작하는 선택자는 legacy처럼 쓰지 않는다.
   */
  titleHints?: string[];
  /** 칸별 읽기 규칙(site-adapter 출처) */
  fields?: Partial<Record<AdapterField, FieldRule[]>>;
  /** 상세 화면 표의 라벨 → 칸 */
  labels?: Record<string, AdapterField>;
  /** 사이트가 늘 같은 값(서울역사의 발행기관 등). 다른 출처가 비운 칸만 채운다 */
  defaults?: Partial<Record<AdapterField, string>>;
  download?: {
    controls?: ControlRule[];
    /** 논문 ID가 든 쿼리 이름(다운로드 주소와 상세 화면을 짝짓는다) */
    idParams?: string[];
    /** 버튼 글자만으로 다운로드 컨트롤로 볼 수 있는가(legacy RELAXED_TEXT_DOWNLOAD_HOSTS) */
    relaxedText?: boolean;
  };
  /** 목록 화면의 한 줄 */
  listRow?: { row: string; title: string; byline?: string };
  /** 절차가 필요한 부분의 코드 모듈 */
  modules?: AdapterModule[];
}
