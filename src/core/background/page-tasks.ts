import { browser } from 'wxt/browser';
import { LLM_MESSAGES, PAPER_MESSAGES } from '../messaging/messages';
import { parseLlmEstimates, type EstimateProvider, type LlmEstimates } from '../match/llm-estimates';
import type { LlmRunPayload, LlmRunReason, LlmRunResponse } from '../llm/run-task';
import type { LearnableField, LearnedAdapter } from '../sites/user-adapter';
import { estimateFieldsOf, type ExtractBibResult } from '../llm/tasks/extract-bib';
import { picksOf, type LearnAdapterOutput } from '../llm/tasks/learn-adapter';

type Run = (payload: LlmRunPayload) => Promise<LlmRunResponse>;
const send: Run = (payload) => browser.runtime.sendMessage({ type: LLM_MESSAGES.RUN, ...payload });
type Tab = { id?: number; url?: string };
/** "AI로 서지 추정" 결과: 저장할 칸(논문 메타데이터 이름) 또는 이유. no-text는 페이지 글을 읽지 못함 */
export type EstimateResult =
  { ok: true; fields: LlmEstimates; provider: EstimateProvider } | { ok: false; reason: LlmRunReason | 'no-text' };

/** "이 사이트 학습" 결과: 만든 규칙과 이 페이지에서 읽은 값, 또는 이유 */
export type LearnResult =
  | { ok: true; automatic?: boolean; adapter: LearnedAdapter; preview: Partial<Record<LearnableField, string>> }
  | { ok: false; reason: LlmRunReason | 'no-outline' | 'nothing-found' | 'stale' | 'invalid' };

/** 페이지 글(맨 위 프레임) → llm-run(서지 추출) → 저장할 칸. 모델은 백그라운드가 부른다(사용자 실행) */
export async function estimateBib(tab: Tab, prefer?: 'external' | 'builtin', run: Run = send): Promise<EstimateResult> {
  if (!Number.isInteger(tab.id)) return { ok: false, reason: 'no-text' };
  let text: string;
  try {
    const response = (await browser.tabs.sendMessage(
      tab.id as number,
      { type: PAPER_MESSAGES.GET_PAGE_TEXT },
      { frameId: 0 },
    )) as {
      success?: boolean;
      text?: string;
    } | null;
    text = response?.success ? String(response.text || '') : '';
  } catch {
    text = '';
  }
  if (!text.trim()) return { ok: false, reason: 'no-text' };
  try {
    const result = await run({
      task: 'extract-bib',
      input: { text, ...(tab.url ? { url: tab.url } : {}) },
      ...(prefer ? { prefer } : {}),
    });
    if (!result?.ok) return { ok: false, reason: result?.reason ?? 'error' };
    const fields = parseLlmEstimates(estimateFieldsOf(result.value as ExtractBibResult));
    const provider: EstimateProvider = result.provider === 'chrome-builtin' ? 'builtin' : 'external';
    return fields && Object.keys(fields).length
      ? { ok: true, fields, provider }
      : { ok: false, reason: 'invalid-output' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** 페이지 개요(맨 위 프레임) → llm-run(learn-adapter, 번호 고르기) → 콘텐츠 스크립트가 규칙을 만들어 이 페이지에 적용 */
export async function learnSite(tab: Tab, run: Run = send, automatic = false): Promise<LearnResult> {
  if (!Number.isInteger(tab.id)) return { ok: false, reason: 'no-outline' };
  const tabId = tab.id as number;
  const scope = automatic ? { autoUrl: tab.url } : {};
  type Outline = { success?: boolean; outlineId?: number; outline?: string };
  let outline: Outline | null;
  try {
    outline = (await browser.tabs.sendMessage(
      tabId,
      { type: PAPER_MESSAGES.GET_PAGE_OUTLINE, ...scope },
      { frameId: 0 },
    )) as Outline | null;
  } catch {
    outline = null;
  }
  if (!outline?.success || !outline.outline) return { ok: false, reason: 'no-outline' };
  let picks;
  try {
    const result = await run({
      task: 'learn-adapter',
      input: { outline: outline.outline, ...(tab.url ? { url: tab.url } : {}) },
    });
    if (!result?.ok) return { ok: false, reason: result?.reason ?? 'error' };
    picks = picksOf(result.value as LearnAdapterOutput);
  } catch {
    return { ok: false, reason: 'error' };
  }
  try {
    const built = (await browser.tabs.sendMessage(
      tabId,
      { type: PAPER_MESSAGES.BUILD_LEARNED_ADAPTER, outlineId: outline.outlineId, picks, ...scope },
      { frameId: 0 },
    )) as
      | { success: true; adapter: LearnedAdapter; preview: Partial<Record<LearnableField, string>> }
      | { success: false; reason?: 'nothing-found' | 'stale' | 'invalid' }
      | null;
    if (!built) return { ok: false, reason: 'error' };
    return built.success
      ? { ok: true, adapter: built.adapter, preview: built.preview }
      : { ok: false, reason: built.reason ?? 'nothing-found' };
  } catch {
    return { ok: false, reason: 'error' };
  }
}
