// 백그라운드가 메시지를 받기 전의 관문(PLAN.md S2, S9).
// 1) 같은 확장에서 온 메시지인지, 2) 종류마다 정해진 발신자(콘텐츠 스크립트·확장 페이지)인지,
// 3) 페이로드 모양과 크기가 정상인지 본다. 컨텍스트의 주소 필드는 신뢰 규칙(trust.ts)으로 고친다.
// 2단계에서는 손으로 쓴 검사다. 3단계에서 zod 스키마로 바꾼다(zod는 콘텐츠 스크립트에 넣지 않는다).
import {
  applyTrust,
  isFromContentScript,
  isFromExtensionPage,
  isOwnExtension,
  resolvePageUrl,
  type SenderLike,
} from '../match/trust';
import { isReportFrameUrl } from '../sites/report-frame';
import { LLM_MESSAGES, LLM_PAGE_TEXT_MAX_CHARS, PAPER_MESSAGES, REPORT_MESSAGES } from './messages';

/** 6.4: 이미지를 받는 LLM 작업 이름(입력 상한이 LLM_IMAGE_INPUT). 작업 정의(core/llm/tasks/pdf-bib)와 맞춘다(시험) */
export const LLM_IMAGE_TASKS: ReadonlySet<string> = new Set(['ocr-bib']);

/** 6.4: llm-run을 멈출 때 쓰는 실행 ID(화면이 만든다) */
const isRunId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(value);

/** 페이로드 크기 상한. 정상 페이지에서는 나올 수 없는 크기만 거른다. */
export const PAYLOAD_LIMITS = {
  URL: 4096,
  TEXT: 2000,
  AUTHORS: 300,
  /** 학습한 어댑터 하나(JSON 글자 수). 값은 백그라운드가 다시 본다(5.5) */
  USER_ADAPTER: 20_000,
  /** llm-run의 입력(JSON 글자 수). 작업이 자기 스키마로 다시 본다(5.1) */
  LLM_INPUT: 50_000,
  /** 6.4: 이미지를 받는 작업(스캔본 첫 쪽 OCR)의 입력. base64 그림 상한(4백만 자)에 여유를 둔다. 그 작업만 이만큼 받는다 */
  LLM_IMAGE_INPUT: 4_001_000,
} as const;

type Sender = 'content' | 'extension-page';

/** 백그라운드가 받는 메시지 종류와 허용 발신자. 여기 없는 종류는 받지 않는다. */
const ACCEPTED: Record<string, Sender> = {
  [PAPER_MESSAGES.DOWNLOAD_CONTEXT]: 'content',
  [PAPER_MESSAGES.GET_TAB_PAGE_INFO]: 'extension-page',
  [PAPER_MESSAGES.SET_USER_EDITS]: 'extension-page',
  [PAPER_MESSAGES.SET_LLM_ESTIMATE]: 'extension-page',
  [PAPER_MESSAGES.GET_LLM_ESTIMATE]: 'extension-page',
  // 5.5: 학습한 어댑터. 콘텐츠는 자기 호스트의 것을 읽기만, 저장·목록은 확장 화면만
  [PAPER_MESSAGES.GET_USER_ADAPTER]: 'content',
  [PAPER_MESSAGES.LIST_USER_ADAPTERS]: 'extension-page',
  [PAPER_MESSAGES.SET_USER_ADAPTER]: 'extension-page',
  [PAPER_MESSAGES.GET_DOWNLOAD_DIAGNOSTICS]: 'extension-page',
  [PAPER_MESSAGES.CLEAR_DOWNLOAD_DIAGNOSTICS]: 'extension-page',
  [PAPER_MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED]: 'extension-page',
  [REPORT_MESSAGES.DOWNLOAD_CONTEXT]: 'content',
  [REPORT_MESSAGES.PAGE_READY]: 'content',
  [REPORT_MESSAGES.REPORT_METADATA_EXTRACTED]: 'content',
  [REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST]: 'content',
  // 5.1: LLM은 확장 페이지(팝업·옵션)의 버튼으로만 부른다. 콘텐츠 스크립트는 부르지 못한다(11.3).
  [LLM_MESSAGES.STATUS]: 'extension-page',
  [LLM_MESSAGES.RUN]: 'extension-page',
  [LLM_MESSAGES.CANCEL]: 'extension-page',
  // 5.4: 자동 실행용 페이지 글은 콘텐츠 스크립트가 넘긴다(LLM을 부르는 것은 백그라운드다).
  [LLM_MESSAGES.AUTO_RULE]: 'content',
  [LLM_MESSAGES.AUTO_EXTRACT]: 'content',
  // 5.8: 키 보관소는 확장 화면(옵션의 LLM 연결 화면, 5.10)에서만
  [LLM_MESSAGES.TEST_CONNECTION]: 'extension-page',
  [LLM_MESSAGES.VAULT_STATUS]: 'extension-page',
  [LLM_MESSAGES.VAULT_SETUP]: 'extension-page',
  [LLM_MESSAGES.VAULT_UNLOCK]: 'extension-page',
  [LLM_MESSAGES.VAULT_LOCK]: 'extension-page',
  [LLM_MESSAGES.VAULT_SET_KEY]: 'extension-page',
  [LLM_MESSAGES.VAULT_REMOVE_KEY]: 'extension-page',
  [LLM_MESSAGES.VAULT_CHANGE_PASSWORD]: 'extension-page',
  [LLM_MESSAGES.VAULT_RESET]: 'extension-page',
  [LLM_MESSAGES.VAULT_SET_AUTO_LOCK]: 'extension-page',
  [LLM_MESSAGES.SAVE_CONFIG]: 'extension-page',
  // 6.6b: 사용 한도는 확장 화면(옵션 AI 탭·폴더 정리)에서만
  [LLM_MESSAGES.USAGE_STATUS]: 'extension-page',
  [LLM_MESSAGES.USAGE_SAVE]: 'extension-page',
  [LLM_MESSAGES.USAGE_CLEAR]: 'extension-page',
};

/** 보고서 쪽 콘텐츠 메시지: 보고서 프레임에서 온 것만 받는다(보고서 콘텐츠 스크립트는 거기서만 돈다). */
const REPORT_CONTENT_TYPES = new Set<string>([
  REPORT_MESSAGES.DOWNLOAD_CONTEXT,
  REPORT_MESSAGES.PAGE_READY,
  REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
  REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST,
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 문자열·숫자·불리언·null만 담긴 평평한 객체이고 문자열이 상한 이하인가(authors 같은 배열은 따로 본다). */
function hasSaneFields(value: Record<string, unknown>, urlKeys: readonly string[]): boolean {
  for (const [key, field] of Object.entries(value)) {
    if (field === null || field === undefined || typeof field === 'number' || typeof field === 'boolean') continue;
    if (typeof field === 'string') {
      if (field.length > (urlKeys.includes(key) ? PAYLOAD_LIMITS.URL : PAYLOAD_LIMITS.TEXT)) return false;
      continue;
    }
    if (Array.isArray(field)) {
      if (field.length > PAYLOAD_LIMITS.AUTHORS) return false;
      if (!field.every((item) => typeof item === 'string' && item.length <= PAYLOAD_LIMITS.TEXT)) return false;
      continue;
    }
    if (isPlainObject(field)) continue; // 중첩 객체(논문 metadata)는 호출하는 쪽이 따로 본다.
    return false;
  }
  return true;
}

const CONTEXT_URL_KEYS = ['pageUrl', 'downloadUrl', 'url'] as const;

export function isSanePaperContext(context: unknown): context is Record<string, unknown> {
  if (!isPlainObject(context) || !hasSaneFields(context, CONTEXT_URL_KEYS)) return false;
  if (
    context.metadata !== undefined &&
    !(isPlainObject(context.metadata) && hasSaneFields(context.metadata, ['pageUrl', 'url']))
  )
    return false;
  return Object.values(context).every((field) => !isPlainObject(field) || field === context.metadata);
}

export function isSaneReportContext(context: unknown): context is Record<string, unknown> {
  return (
    isPlainObject(context) &&
    hasSaneFields(context, CONTEXT_URL_KEYS) &&
    Object.values(context).every((f) => !isPlainObject(f))
  );
}

function frameUrlOf(sender: SenderLike): string {
  if (sender.url && /^https?:/i.test(sender.url)) return sender.url;
  return sender.origin && sender.origin !== 'null' ? `${sender.origin}/` : '';
}

export type GuardResult = { ok: true; message: Record<string, unknown> } | { ok: false; reason: string };

/**
 * 메시지를 검사하고, 받아도 되면 주소 필드를 고친 사본을 돌려준다.
 */
export function guardMessage(message: unknown, sender: SenderLike, runtimeId: string | undefined): GuardResult {
  if (!isPlainObject(message) || typeof message.type !== 'string') return { ok: false, reason: 'not-a-message' };
  const expected = ACCEPTED[message.type];
  if (!expected) return { ok: false, reason: 'unknown-type' };
  if (!isOwnExtension(sender, runtimeId)) return { ok: false, reason: 'foreign-sender' };
  if (expected === 'content' && !isFromContentScript(sender)) return { ok: false, reason: 'not-content-script' };
  if (expected === 'extension-page' && !isFromExtensionPage(sender, runtimeId))
    return { ok: false, reason: 'not-extension-page' };
  if (REPORT_CONTENT_TYPES.has(message.type) && !isReportFrameUrl(frameUrlOf(sender)))
    return { ok: false, reason: 'not-report-frame' };

  switch (message.type) {
    case PAPER_MESSAGES.DOWNLOAD_CONTEXT:
      if (!isSanePaperContext(message.context)) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { ...message, context: applyTrust(message.context, sender) } };
    case REPORT_MESSAGES.DOWNLOAD_CONTEXT:
      if (!isSaneReportContext(message.context)) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { ...message, context: applyTrust(message.context, sender) } };
    case REPORT_MESSAGES.PAGE_READY:
      if (!hasSaneFields(message, ['pageUrl'])) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { ...message, pageUrl: resolvePageUrl(message.pageUrl, sender) } };
    case REPORT_MESSAGES.REPORT_METADATA_EXTRACTED:
      if (!isSaneReportContext(message.metadata)) return { ok: false, reason: 'bad-payload' };
      return {
        ok: true,
        message: { ...message, metadata: { ...message.metadata, url: resolvePageUrl(message.metadata.url, sender) } },
      };
    case REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST:
      // 요청에는 실을 것이 없다. 어느 탭·프레임인지는 sender로만 정한다.
      return { ok: true, message: { type: message.type } };
    case PAPER_MESSAGES.SET_USER_EDITS: {
      // 필드 값의 모양은 백그라운드가 스키마로 본다(core/match/user-edits). 여기서는 크기만 막는다.
      const target = message.target;
      if (!isPlainObject(target) || !hasSaneFields(target, ['pageUrl']) || !isPlainObject(message.edits))
        return { ok: false, reason: 'bad-payload' };
      if (!hasSaneFields(message.edits, [])) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { type: message.type, target, edits: message.edits } };
    }
    case LLM_MESSAGES.STATUS:
      return { ok: true, message: { type: message.type } };
    case LLM_MESSAGES.RUN: {
      const { task, input, prefer, runId } = message;
      if (typeof task !== 'string' || !/^[a-z0-9-]{1,64}$/.test(task)) return { ok: false, reason: 'bad-payload' };
      if (runId !== undefined && !isRunId(runId)) return { ok: false, reason: 'bad-payload' };
      if (prefer !== undefined && prefer !== 'default' && prefer !== 'external' && prefer !== 'builtin')
        return { ok: false, reason: 'bad-payload' };
      let size: number;
      try {
        size = JSON.stringify(input ?? null).length;
      } catch {
        return { ok: false, reason: 'bad-payload' };
      }
      if (size > (LLM_IMAGE_TASKS.has(task) ? PAYLOAD_LIMITS.LLM_IMAGE_INPUT : PAYLOAD_LIMITS.LLM_INPUT))
        return { ok: false, reason: 'bad-payload' };
      // 실행 계기(trigger)는 받지 않는다. 처리하는 쪽이 늘 사용자 실행으로 부른다.
      return {
        ok: true,
        message: { type: message.type, task, input, ...(prefer ? { prefer } : {}), ...(runId ? { runId } : {}) },
      };
    }
    case LLM_MESSAGES.CANCEL: {
      if (!isRunId(message.runId)) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { type: message.type, runId: message.runId } };
    }
    case PAPER_MESSAGES.SET_LLM_ESTIMATE: {
      // 값의 모양은 백그라운드가 스키마로 본다(core/match/llm-estimates). 여기서는 크기만 막는다.
      const target = message.target;
      if (!isPlainObject(target) || !hasSaneFields(target, ['pageUrl']) || !isPlainObject(message.fields))
        return { ok: false, reason: 'bad-payload' };
      if (!hasSaneFields(message.fields, [])) return { ok: false, reason: 'bad-payload' };
      // 5.11: 만든 쪽(builtin·external)만 받는다
      const provider = message.provider === 'builtin' || message.provider === 'external' ? message.provider : undefined;
      return {
        ok: true,
        message: { type: message.type, target, fields: message.fields, ...(provider ? { provider } : {}) },
      };
    }
    case PAPER_MESSAGES.GET_LLM_ESTIMATE:
      if (!isPlainObject(message.target) || !hasSaneFields(message.target, ['pageUrl']))
        return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { type: message.type, target: message.target } };
    case LLM_MESSAGES.AUTO_RULE:
      if (sender.frameId !== 0 || !sender.tab?.id || !sender.url) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { type: message.type, pageUrl: sender.url, tabId: sender.tab.id } };
    case LLM_MESSAGES.AUTO_EXTRACT: {
      const { text, doi, title } = message;
      if (typeof text !== 'string' || !text.trim() || text.length > LLM_PAGE_TEXT_MAX_CHARS)
        return { ok: false, reason: 'bad-payload' };
      if (!hasSaneFields({ doi, title }, [])) return { ok: false, reason: 'bad-payload' };
      // 주소는 발신자 프레임으로 고친다(페이지가 밝힌 주소를 믿지 않는다).
      return {
        ok: true,
        message: {
          type: message.type,
          pageUrl: resolvePageUrl(message.pageUrl, sender),
          doi: typeof doi === 'string' ? doi : '',
          title: typeof title === 'string' ? title : '',
          text,
        },
      };
    }
    case PAPER_MESSAGES.GET_USER_ADAPTER:
      // 어느 호스트인지는 발신자 프레임으로만 정한다.
      return { ok: true, message: { type: message.type, pageUrl: resolvePageUrl(undefined, sender) } };
    case PAPER_MESSAGES.LIST_USER_ADAPTERS:
      return { ok: true, message: { type: message.type } };
    case PAPER_MESSAGES.SET_USER_ADAPTER: {
      const { pageUrl, host, adapter } = message;
      if (pageUrl !== undefined && (typeof pageUrl !== 'string' || pageUrl.length > PAYLOAD_LIMITS.URL))
        return { ok: false, reason: 'bad-payload' };
      if (host !== undefined && (typeof host !== 'string' || host.length > 253))
        return { ok: false, reason: 'bad-payload' };
      if (adapter !== null && !isPlainObject(adapter)) return { ok: false, reason: 'bad-payload' };
      if (JSON.stringify(adapter).length > PAYLOAD_LIMITS.USER_ADAPTER) return { ok: false, reason: 'bad-payload' };
      return {
        ok: true,
        message: {
          type: message.type,
          ...(pageUrl !== undefined ? { pageUrl } : {}),
          ...(host !== undefined ? { host } : {}),
          adapter,
        },
      };
    }
    case LLM_MESSAGES.VAULT_SETUP:
    case LLM_MESSAGES.VAULT_UNLOCK:
    case LLM_MESSAGES.VAULT_CHANGE_PASSWORD:
    case LLM_MESSAGES.VAULT_SET_KEY:
    case LLM_MESSAGES.VAULT_REMOVE_KEY:
    case LLM_MESSAGES.VAULT_SET_AUTO_LOCK: {
      // 5.8: 문자열 칸의 크기만 막는다(값은 보관소가 다시 본다). 아는 칸만 넘긴다.
      const KEYS = ['password', 'oldPassword', 'newPassword', 'provider', 'apiKey', 'baseUrl'];
      const out: Record<string, unknown> = { type: message.type };
      for (const key of KEYS) {
        const value = message[key];
        if (value === undefined) continue;
        if (typeof value !== 'string' || value.length > PAYLOAD_LIMITS.URL) return { ok: false, reason: 'bad-payload' };
        out[key] = value;
      }
      if (message.minutes !== undefined) {
        if (typeof message.minutes !== 'number') return { ok: false, reason: 'bad-payload' };
        out.minutes = message.minutes;
      }
      return { ok: true, message: out };
    }
    case LLM_MESSAGES.SAVE_CONFIG: {
      const { activeExternal, model, compatibleBaseUrl, autoEnrichExternal } = message;
      const out: Record<string, unknown> = { type: message.type };
      if (activeExternal !== undefined) {
        if (activeExternal !== null && typeof activeExternal !== 'string') return { ok: false, reason: 'bad-payload' };
        out.activeExternal = activeExternal;
      }
      if (model !== undefined) {
        if (!isPlainObject(model) || typeof model.provider !== 'string' || typeof model.id !== 'string')
          return { ok: false, reason: 'bad-payload' };
        if (model.id.length > 200) return { ok: false, reason: 'bad-payload' };
        out.model = { provider: model.provider, id: model.id };
      }
      if (compatibleBaseUrl !== undefined) {
        if (typeof compatibleBaseUrl !== 'string' || compatibleBaseUrl.length > PAYLOAD_LIMITS.URL)
          return { ok: false, reason: 'bad-payload' };
        out.compatibleBaseUrl = compatibleBaseUrl;
      }
      if (message.compatibleDisableReasoning !== undefined) {
        if (typeof message.compatibleDisableReasoning !== 'boolean') return { ok: false, reason: 'bad-payload' };
        out.compatibleDisableReasoning = message.compatibleDisableReasoning;
      }
      if (message.preferExternal !== undefined) {
        if (typeof message.preferExternal !== 'boolean') return { ok: false, reason: 'bad-payload' };
        out.preferExternal = message.preferExternal;
      }
      if (autoEnrichExternal !== undefined) {
        if (typeof autoEnrichExternal !== 'boolean') return { ok: false, reason: 'bad-payload' };
        out.autoEnrichExternal = autoEnrichExternal;
      }
      return { ok: true, message: out };
    }
    case LLM_MESSAGES.USAGE_SAVE: {
      // 모양·범위는 백그라운드가 본다(llm/usage/limits). 여기서는 크기만 막는다
      if (!isPlainObject(message.settings)) return { ok: false, reason: 'bad-payload' };
      let size: number;
      try {
        size = JSON.stringify(message.settings).length;
      } catch {
        return { ok: false, reason: 'bad-payload' };
      }
      if (size > 2000) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message: { type: message.type, settings: message.settings } };
    }
    case LLM_MESSAGES.USAGE_STATUS:
    case LLM_MESSAGES.USAGE_CLEAR:
    case LLM_MESSAGES.TEST_CONNECTION:
    case LLM_MESSAGES.VAULT_STATUS:
    case LLM_MESSAGES.VAULT_LOCK:
    case LLM_MESSAGES.VAULT_RESET:
      return { ok: true, message: { type: message.type } };
    case PAPER_MESSAGES.GET_TAB_PAGE_INFO:
      if (!Number.isInteger(message.tabId)) return { ok: false, reason: 'bad-payload' };
      return { ok: true, message };
    default:
      return { ok: true, message };
  }
}
