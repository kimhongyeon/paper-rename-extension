// 시간 관련 상수. 다운로드 결정 경로의 시간 예산(PLAN.md 4.1)과 함께 본다.

/**
 * 등록되지 않은 주소를 판정하기 전에 허용 목록(저장소)을 읽어 오기를 기다리는 최대 시간.
 * 서비스 워커가 막 깨어났을 때만 실제로 기다린다. 등록 사이트는 허용 목록이 필요 없어 기다리지 않는다.
 */
export const ALLOWED_SITES_WAIT_MS = 300;

// 4.14: 아래는 legacy constants에서 옮겼다(값 그대로).

/**
 * 논문 컨텍스트 보관 상한. 상세 페이지를 한참 읽다가 내려받는 경우가 흔해 넉넉히 둔다.
 * 오래된 컨텍스트는 같은 탭이거나 논문 ID·주소가 맞을 때만 임계점을 넘으므로, 이 값이 길다고 엉뚱한 이름이 붙지는 않는다.
 */
export const CONTEXT_TTL_MS = 30 * 60 * 1000;

/** RISS 상세 페이지 보강을 기다리는 최대 시간 */
export const CONTEXT_SETTLE_DELAY_MS = 800;

/** Crossref 서지 보강이 다운로드를 붙잡지 않도록 하는 상한 */
export const CROSSREF_FETCH_TIMEOUT_MS = 3000;

/** 보고서 콘텐츠 스크립트의 시간(e-minwon 순차 다운로드, 페이지 준비 재시도) */
export const REPORT_TIMING = {
  EMINWON_QUEUE_ACK_TIMEOUT_MS: 10000,
  EMINWON_QUEUE_AFTER_ACK_DELAY_MS: 350,
  EMINWON_QUEUE_CLICK_DELAY_MS: 120,
  PAGE_INIT_RETRY_DELAYS_MS: [1000, 3000, 6000],
} as const;
