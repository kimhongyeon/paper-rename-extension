// 확장 내부 메시지의 종류와 모양. 원본 두 확장의 메시지를 그대로 옮겼다(PLAN.md 4.3).
// 접두사로 어느 쪽(논문·보고서)의 메시지인지 가린다. 1.15에서 접두사가 없던 두 종류에 arch-report-를 붙였다.
//
// 페이로드의 세부 모양은 2단계(S9)에서 검증 함수와 함께, 3단계에서 zod 스키마로 정한다.
// 지금은 종류 이름과 방향을 한곳에 모아 두는 것이 목적이다.

export const PAPER_MESSAGE_PREFIX = 'paper-rename-';
export const REPORT_MESSAGE_PREFIX = 'arch-report-';
export const LLM_MESSAGE_PREFIX = 'llm-';

/** 논문 쪽 메시지(원본 legacy-paper/src/constants.js의 MESSAGES). */
export const PAPER_MESSAGES = {
  /** 콘텐츠 → 백그라운드: 페이지에서 만든 컨텍스트. `{ context }` */
  DOWNLOAD_CONTEXT: 'paper-rename-download-context',
  /** 팝업 → 콘텐츠: 현재 페이지의 서지. 응답 `{ success, academic, metadata }` */
  GET_PAGE_INFO: 'paper-rename-get-page-info',
  /** 팝업 → 백그라운드: 탭의 저장된 서지. `{ tabId }` → `{ success, academic?, metadata? }` */
  GET_TAB_PAGE_INFO: 'paper-rename-get-tab-page-info',
  /** 팝업 → 백그라운드: 고친 서지(B11, 3.10). `{ target: { paperKey? | pageUrl, doi?, title? }, edits }` → `{ success, paperKey? }` */
  SET_USER_EDITS: 'paper-rename-set-user-edits',
  /** 팝업 → 백그라운드: AI가 추정한 서지(5.4). `{ target: { paperKey? | pageUrl, doi?, title? }, fields }` → `{ success, paperKey? }` */
  SET_LLM_ESTIMATE: 'paper-rename-set-llm-estimate',
  /** 팝업 → 백그라운드: 저장된 AI 추정(5.4). `{ target }` → `{ success, fields }` */
  GET_LLM_ESTIMATE: 'paper-rename-get-llm-estimate',
  /** 팝업 → 콘텐츠(맨 위 프레임): AI 추정에 넣을 페이지 글(5.4). 응답 `{ success, text }`(LLM_PAGE_TEXT_MAX_CHARS까지) */
  GET_PAGE_TEXT: 'paper-rename-get-page-text',
  /**
   * 콘텐츠 → 백그라운드: 이 프레임 호스트의 학습한 어댑터(5.5). `{ pageUrl }`(관문이 발신자 프레임으로 고친다)
   * → `{ success, host, adapter: { fields?, labels? } | null }`
   */
  GET_USER_ADAPTER: 'paper-rename-get-user-adapter',
  /** 팝업·옵션 → 백그라운드: 학습한 어댑터 목록(5.5). → `{ success, adapters: [{ host, at, fields?, labels? }] }` */
  LIST_USER_ADAPTERS: 'paper-rename-list-user-adapters',
  /**
   * 팝업·옵션 → 백그라운드: 학습한 어댑터 저장(5.5). `{ pageUrl, adapter }`(팝업, 새로 배움) 또는 `{ host, adapter }`
   * (옵션, 이미 있는 것). adapter가 null이면 지운다. → `{ success, host?, errors? }`
   */
  SET_USER_ADAPTER: 'paper-rename-set-user-adapter',
  /**
   * 팝업 → 콘텐츠(맨 위 프레임): "이 사이트 학습"에 넣을 축약 개요(5.5). 응답 `{ success, outlineId, outline }`.
   * 번호 → 요소는 콘텐츠 스크립트가 들고 있는다(BUILD_LEARNED_ADAPTER에서 쓴다)
   */
  GET_PAGE_OUTLINE: 'paper-rename-get-page-outline',
  /**
   * 팝업 → 콘텐츠(맨 위 프레임): 모델이 고른 번호로 어댑터를 만들어 이 페이지에 적용해 본다(5.5).
   * `{ outlineId, picks: { title?: number[], … } }` → `{ success: true, adapter, preview } | { success: false, reason }`
   */
  BUILD_LEARNED_ADAPTER: 'paper-rename-build-learned-adapter',
  /** 팝업 → 콘텐츠: 학습한 어댑터가 바뀌었다(5.5). 콘텐츠가 GET_USER_ADAPTER로 다시 받는다 */
  USER_ADAPTER_CHANGED: 'paper-rename-user-adapter-changed',
  /** 개발용(콘솔) → 백그라운드: 다운로드 진단 기록 */
  GET_DOWNLOAD_DIAGNOSTICS: 'paper-rename-get-download-diagnostics',
  CLEAR_DOWNLOAD_DIAGNOSTICS: 'paper-rename-clear-download-diagnostics',
  SET_DOWNLOAD_DIAGNOSTICS_ENABLED: 'paper-rename-set-download-diagnostics-enabled',
} as const;

/** 보고서 쪽 메시지(원본 legacy-archreport/src/constants.js의 MESSAGES). */
export const REPORT_MESSAGES = {
  /** 콘텐츠 → 백그라운드: 다운로드 컨텍스트. `{ context }` */
  DOWNLOAD_CONTEXT: 'arch-report-download-context',
  /** 콘텐츠 → 백그라운드: 페이지 준비. `{ source, pageUrl }` */
  PAGE_READY: 'arch-report-page-ready',
  /** 콘텐츠 → 백그라운드: 팝업 인용용 메타데이터. `{ metadata }` (1.15 이전: report-metadata-extracted) */
  REPORT_METADATA_EXTRACTED: 'arch-report-metadata-extracted',
  /** 팝업 → 콘텐츠: 현재 보고서 제목 등. (1.15 이전: get-report-title) */
  GET_REPORT_TITLE: 'arch-report-get-title',
  /** 백그라운드 → 콘텐츠(프레임 지정): e-minwon 순차 다운로드 시작. `{ downloadId }` */
  START_EMINWON_QUEUE: 'arch-report-start-eminwon-download-queue',
  /** 백그라운드 → 콘텐츠: 순차 다운로드 중 하나가 시작됨 */
  EMINWON_QUEUE_DOWNLOAD_STARTED: 'arch-report-eminwon-queue-download-started',
  /**
   * 콘텐츠(자식 프레임) → 백그라운드: 같은 탭 e-minwon 프레임의 컨텍스트를 달라. 응답 `{ contexts }`.
   * 2.6(PLAN.md S4)에서 프레임 간 postMessage를 없애고 백그라운드가 중계한다.
   */
  EMINWON_CONTEXT_REQUEST: 'arch-report-eminwon-context-request',
  /** 백그라운드 → 콘텐츠(e-minwon 프레임 지정): 이 프레임의 컨텍스트. 응답 `{ contexts }` */
  EMINWON_GET_CONTEXTS: 'arch-report-eminwon-get-contexts',
} as const;

/** LLM 메시지(PLAN.md 11.3, 5.1). 팝업·옵션(확장 페이지) → 백그라운드만. 콘텐츠 스크립트는 LLM을 직접 부르지 않는다 */
export const LLM_MESSAGES = {
  /** 쓸 수 있는지. 응답 LlmStatus */
  STATUS: 'llm-status',
  /** 작업 실행. `{ task, input, prefer?, runId? }` → `{ ok: true, value, provider } | { ok: false, reason }` */
  RUN: 'llm-run',
  /**
   * 6.4: 실행 중인 llm-run 멈추기. `{ runId }` → `{ ok: true, cancelled: boolean }`. llm-run에 runId를 붙여 보낸 것만 멈출 수 있다
   * (화면의 취소가 이미 나간 외부 모델 호출을 끊는다. 과금 보호)
   */
  CANCEL: 'llm-cancel',
  /**
   * 콘텐츠 → 백그라운드(5.4 자동 실행): 결정론적으로 제목이나 저자를 얻지 못한 상세 페이지의 글을 넘긴다.
   * `{ pageUrl, doi?, title?, text }`. 콘텐츠 스크립트는 LLM을 부르지 않는다: 조건은 모두 백그라운드가 다시 본다. 응답 없음
   */
  AUTO_RULE: 'llm-auto-rule',
  AUTO_EXTRACT: 'llm-auto-extract',
  // 5.8 키 보관소(PLAN.md 11.7). 확장 화면 → 백그라운드만. 응답은 이유 코드·상태(last4·출처)뿐이고 키를 돌려주지 않는다.
  /** → `{ ok, status: { exists, unlocked, items: { [제공자]: { last4, origin } } }, autoLockMinutes }` */
  VAULT_STATUS: 'llm-vault-status',
  /** `{ password }` → `{ ok } | { ok: false, reason }` */
  VAULT_SETUP: 'llm-vault-setup',
  /** `{ password }` */
  VAULT_UNLOCK: 'llm-vault-unlock',
  VAULT_LOCK: 'llm-vault-lock',
  /** `{ provider, apiKey, baseUrl? }`(baseUrl은 openai_compatible만) */
  VAULT_SET_KEY: 'llm-vault-set-key',
  /** `{ provider }` */
  VAULT_REMOVE_KEY: 'llm-vault-remove-key',
  /** `{ oldPassword, newPassword }` */
  VAULT_CHANGE_PASSWORD: 'llm-vault-change-password',
  /** 보관소를 지운다(암호를 잊었을 때, 되돌릴 수 없다) */
  VAULT_RESET: 'llm-vault-reset',
  /** 5.9: 외부 모델 연결 시험(아주 짧은 답, 다시 부르지 않음). → `{ ok } | { ok: false, reason }` */
  TEST_CONNECTION: 'llm-test-connection',
  /**
   * 5.10: 연결 설정(비밀 아님) 저장. `{ activeExternal?, model?: { provider, id }, compatibleBaseUrl?, autoEnrichExternal? }`.
   * 백그라운드가 한곳에서 합쳐 검사한다(자동 잠금 분과 같은 저장 값을 덮지 않게). → `{ ok } | { ok: false, reason }`
   */
  SAVE_CONFIG: 'llm-vault-save-config',
  /** `{ minutes }`(0이면 자동 잠금 끔) */
  VAULT_SET_AUTO_LOCK: 'llm-vault-set-auto-lock',
  // 6.6b 외부 LLM 사용 한도(PLAN.md 11.10). 확장 화면 → 백그라운드만
  /** → `{ ok: true, status: UsageStatus }`(설정·창마다 합계·제공자마다 합계·지금 막혔는지) */
  USAGE_STATUS: 'llm-usage-status',
  /** `{ settings: UsageSettings }` → `{ ok } | { ok: false, reason: 'bad-limit', problem }` */
  USAGE_SAVE: 'llm-usage-save',
  /** 사용 기록을 지운다(창의 합계도 0이 된다) */
  USAGE_CLEAR: 'llm-usage-clear',
} as const;

/** 자동 실행에 넘기는 페이지 글의 최대 글자 수(서지 추출 작업이 프롬프트에 넣는 만큼) */
export const LLM_PAGE_TEXT_MAX_CHARS = 6000;

export type PaperMessageType = (typeof PAPER_MESSAGES)[keyof typeof PAPER_MESSAGES];
export type ReportMessageType = (typeof REPORT_MESSAGES)[keyof typeof REPORT_MESSAGES];

/** 메시지가 어느 쪽 것인지 접두사로 정한다. 모르는 메시지면 null. */
export function messageSide(message: unknown): 'paper' | 'report' | 'llm' | null {
  if (!message || typeof message !== 'object') return null;
  const type = (message as { type?: unknown }).type;
  if (typeof type !== 'string') return null;
  if (type.startsWith(PAPER_MESSAGE_PREFIX)) return 'paper';
  if (type.startsWith(REPORT_MESSAGE_PREFIX)) return 'report';
  if (type.startsWith(LLM_MESSAGE_PREFIX)) return 'llm';
  return null;
}
