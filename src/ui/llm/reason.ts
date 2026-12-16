// LLM 실패 이유 → 화면 문구(PLAN.md 11.1, 11.4.1, 5.2b). 모든 LLM 기능 화면이 같은 문구를 쓴다(화면은 5.4~5.10).
// unsupported-language의 "외부 모델 연결" 단추는 연결 화면(5.10)이 생기면 붙인다.
import type { LlmRunReason } from '../../core/llm/run-task';
import { t } from '../i18n';

const KEYS = {
  unsupported: 'llm.reason.unsupported',
  'unsupported-language': 'llm.reason.unsupportedLanguage',
  'needs-download': 'llm.reason.needsDownload',
  downloading: 'llm.reason.downloading',
  locked: 'llm.reason.locked',
  'not-configured': 'llm.reason.notConfigured',
  error: 'llm.reason.error',
  'invalid-output': 'llm.reason.invalidOutput',
  'too-long': 'llm.reason.tooLong',
  'no-vision': 'llm.reason.noVision',
  aborted: 'llm.reason.aborted',
  'unknown-task': 'llm.reason.unknownTask',
  'invalid-input': 'llm.reason.invalidInput',
  'no-permission': 'llm.reason.noPermission',
  'empty-response': 'llm.reason.emptyResponse',
  'connection-failed': 'llm.reason.connectionFailed',
  'auth-failed': 'llm.reason.authFailed',
  'rate-limited': 'llm.reason.rateLimited',
  timeout: 'llm.reason.timeout',
  quota: 'llm.reason.quota',
} as const satisfies Record<LlmRunReason, string>;

export function llmReasonMessage(reason: LlmRunReason): string {
  return t(KEYS[reason]);
}

/** 모르는 이유 글도 받는다(메시지로 온 값). 모르면 error 문구 */
export function llmReasonText(reason: string): string {
  return llmReasonMessage((reason in KEYS ? reason : 'error') as LlmRunReason);
}
