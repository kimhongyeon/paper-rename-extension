// 서비스 워커의 LLM 쪽(PLAN.md 11.3, 5.1). llm-status(쓸 수 있는지)와 llm-run(작업 실행)을 받는다.
// 관문(messaging/guard)이 확장 페이지에서 온 메시지만 넘긴다. 다운로드 파일명 결정 경로와는 닿지 않는다(11.2).
// 5.4: 자동 실행(llm-auto-extract). 콘텐츠 스크립트가 넘긴 페이지 글로 서지를 추정해 논문 쪽 저장소에 넣는다.
// 논문 쪽은 core/llm을 모르므로 엔트리포인트가 저장 함수(estimates)를 넘긴다.
import type { LlmClient } from '../llm/client';
import { runLlmTask, type LlmRunPayload } from '../llm/run-task';
import { estimateFieldsOf, type ExtractBibResult } from '../llm/tasks/extract-bib';
import type { LlmTask } from '../llm/tasks/task';
import { LLM_MESSAGES } from '../messaging/messages';
import type { VaultBackground } from './vault-background';
import type { Area } from '../vault/vault';
import { isAcademicListPage, isAcademicMainPage } from '../sites/paper-source';
import { isAcademicSite } from '../sites/site-policy';
import { checkUsageSettings, toUsageSettings, type UsageSettings } from '../llm/usage/limits';

type SendResponse = (response: unknown) => void;

/** AI 추정 저장소(논문 쪽 paper-background가 가진 것) */
export interface EstimateStore {
  /** 자동 실행이 넘긴 주소·DOI·제목으로 만든 논문 열쇠(다운로드 때 컨텍스트와 같은 규칙) */
  keyFor(pageUrl: string, doi: string, title: string): string;
  has(key: string, callback: (has: boolean) => void): void;
  /** provider(5.11): 만든 쪽. 내장이면 팝업이 "외부 모델로 다시 시도"를 보인다 */
  save(key: string, fields: unknown, callback?: (ok: boolean) => void, provider?: 'builtin' | 'external'): void;
}

export interface LlmBackgroundOptions {
  client: LlmClient;
  tasks: readonly LlmTask[];
  /** 없으면 자동 실행을 받지 않는다 */
  estimates?: EstimateStore;
  suggestRule?: (url: string, tabId: number) => Promise<void>;
  offerDownload?: (pageUrl: string, tabId: number, key: string) => void;
  requestAccess?: (pageUrl: string, tabId: number) => Promise<boolean>;
  onAutoExtractDone?: (key: string, saved: boolean) => void;
  /** 5.8 키 보관소(llm-vault-* 메시지) */
  vault?: VaultBackground;
  /** 5.9 자동 실행 전역 상한: 시간당 횟수를 세는 세션 저장소, 외부 자동 보강이 켜졌는지 */
  autoRuns?: { session: Area; autoExternal: () => Promise<boolean>; now?: () => number };
  /** 5.9 연결 시험(외부 제공자의 ping, 5.10 화면) */
  testConnection?: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** 6.6b 사용 한도(llm-usage-* 메시지): 상태, 설정 저장(검사한 값만), 기록 지우기 */
  usage?: {
    status(): Promise<unknown>;
    save(settings: UsageSettings): Promise<void>;
    clear(): Promise<void>;
  };
}

export { AUTO_RUN_CAPS } from '../llm/llm-config';
import { AUTO_RUN_CAPS } from '../llm/llm-config';
export const AUTO_RUNS_SESSION_KEY = 'llmAutoRuns';

/**
 * 자동 실행할 페이지인가(11.2): 등록 사이트 또는 사용자가 허용한 사이트의, 첫 화면·목록 화면이 아닌 페이지.
 * 콘텐츠 스크립트가 밝힌 조건(제목·저자가 없다)은 믿지만, 사이트와 화면 종류는 여기서 다시 본다.
 */
export function isAutoExtractPage(pageUrl: string): boolean {
  return Boolean(pageUrl) && isAcademicSite(pageUrl) && !isAcademicMainPage(pageUrl) && !isAcademicListPage(pageUrl);
}

export function createLlmBackground({
  client,
  tasks,
  estimates,
  requestAccess,
  suggestRule,
  offerDownload,
  onAutoExtractDone,
  vault,
  autoRuns,
  testConnection,
  usage,
}: LlmBackgroundOptions) {
  /** 상한 안이면 한 번을 세고 true. 세는 곳이 없으면(시험·옛 배선) 늘 true */
  async function takeAutoSlot(): Promise<boolean> {
    if (!autoRuns) return true;
    const kind = (await autoRuns.autoExternal()) ? 'external' : 'builtin';
    const hour = Math.floor((autoRuns.now ?? Date.now)() / 3_600_000);
    const stored = (await autoRuns.session.get(AUTO_RUNS_SESSION_KEY))[AUTO_RUNS_SESSION_KEY] as
      { hour?: unknown; count?: unknown } | undefined;
    const count = stored && stored.hour === hour ? Number(stored.count) || 0 : 0;
    if (count >= AUTO_RUN_CAPS[kind]) return false;
    await autoRuns.session.set({ [AUTO_RUNS_SESSION_KEY]: { hour, count: count + 1 } });
    return true;
  }

  // 한 세션에 논문마다 한 번, 한 번에 하나만(내장 모델은 첫 호출이 30초쯤 걸린다, 5.2).
  const attempted = new Set<string>();
  let running = false;

  function autoExtract(
    tabId: number | undefined,
    message: { pageUrl?: unknown; doi?: unknown; title?: unknown; text?: unknown },
  ) {
    const store = estimates;
    if (!store || running) return;
    const pageUrl = String(message.pageUrl ?? '');
    if (!isAutoExtractPage(pageUrl)) return;
    const key = store.keyFor(pageUrl, String(message.doi ?? ''), String(message.title ?? ''));
    if (!key || attempted.has(key)) return;
    attempted.add(key);
    running = true;
    const done = (saved: boolean) => {
      running = false;
      onAutoExtractDone?.(key, saved);
    };
    const run = (target: EstimateStore) => {
      // 자동 실행: 내장 모델(외부 자동 보강을 켰을 때만 외부, 5.9), 내려받기 전이면 그 이유로 끝난다(내려받기를 시작하지 않는다).
      const extract = (retry: boolean) =>
        runLlmTask(
          client,
          tasks,
          {
            task: 'extract-bib',
            input: { text: message.text, url: pageUrl },
            ...(retry ? { prefer: 'external' as const } : {}),
          },
          undefined,
          'auto',
          takeAutoSlot,
        );
      extract(false)
        .then(async (result) => {
          if (
            !result.ok &&
            (result.reason === 'locked' || result.reason === 'no-permission') &&
            tabId !== undefined &&
            requestAccess &&
            (await autoRuns?.autoExternal()) &&
            (await requestAccess(pageUrl, tabId))
          ) {
            result = await extract(true);
          }
          if (!result.ok) {
            if ((result.reason === 'needs-download' || result.reason === 'downloading') && tabId !== undefined)
              offerDownload?.(pageUrl, tabId, key);
            return done(false);
          }
          const fields = estimateFieldsOf(result.value as ExtractBibResult);
          if (!Object.keys(fields).length) return done(false);
          target.save(key, fields, (ok) => done(ok), result.provider === 'chrome-builtin' ? 'builtin' : 'external');
        })
        .catch(() => done(false));
    };
    store.has(key, (has) => {
      if (has) return done(false);
      void takeAutoSlot().then(
        (allowed) => (allowed ? run(store) : done(false)),
        () => done(false),
      );
    });
  }

  /** 6.4: 멈출 수 있는 실행(runId → 중단 신호) */
  const cancellable = new Map<string, AbortController>();

  return {
    takeAutoSlot,
    onMessage(message: unknown, _sender: unknown, sendResponse: SendResponse): boolean {
      const type = (message as { type?: unknown }).type;
      if (vault) {
        const handled = vault.onMessage(message as Record<string, unknown>, sendResponse);
        if (handled !== null) return handled;
      }
      if (type === LLM_MESSAGES.STATUS) {
        client.status().then(sendResponse, () => sendResponse({ available: false, provider: null, reason: 'error' }));
        return true;
      }
      if (type === LLM_MESSAGES.RUN) {
        const payload = message as LlmRunPayload;
        // 6.4: runId가 있으면 llm-cancel로 멈출 수 있게 둔다. 같은 ID가 이미 돌고 있으면 앞의 것을 멈춘다
        const controller = new AbortController();
        const runId = payload.runId;
        if (runId) {
          cancellable.get(runId)?.abort();
          cancellable.set(runId, controller);
        }
        runLlmTask(client, tasks, payload, controller.signal)
          .then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }))
          .finally(() => {
            if (runId && cancellable.get(runId) === controller) cancellable.delete(runId);
          });
        return true;
      }
      if (type === LLM_MESSAGES.CANCEL) {
        const runId = (message as { runId: string }).runId;
        const controller = cancellable.get(runId);
        controller?.abort();
        cancellable.delete(runId);
        sendResponse({ ok: true, cancelled: Boolean(controller) });
        return false;
      }
      if (type === LLM_MESSAGES.TEST_CONNECTION) {
        if (!testConnection) {
          sendResponse({ ok: false, reason: 'not-configured' });
          return false;
        }
        testConnection().then(sendResponse, () => sendResponse({ ok: false, reason: 'error' }));
        return true;
      }
      if (usage && type === LLM_MESSAGES.USAGE_STATUS) {
        usage.status().then(
          (status) => sendResponse({ ok: true, status }),
          () => sendResponse({ ok: false, reason: 'error' }),
        );
        return true;
      }
      if (usage && type === LLM_MESSAGES.USAGE_SAVE) {
        const settings = toUsageSettings((message as { settings?: unknown }).settings);
        // 모양이 틀리면 problem 없이(어느 칸인지 말할 수 없다), 범위가 틀리면 그 칸을 알린다
        const problem = settings ? checkUsageSettings(settings) : null;
        if (!settings || problem) {
          sendResponse({ ok: false, reason: 'bad-limit', problem });
          return false;
        }
        usage.save(settings).then(
          () => sendResponse({ ok: true }),
          () => sendResponse({ ok: false, reason: 'error' }),
        );
        return true;
      }
      if (usage && type === LLM_MESSAGES.USAGE_CLEAR) {
        usage.clear().then(
          () => sendResponse({ ok: true }),
          () => sendResponse({ ok: false, reason: 'error' }),
        );
        return true;
      }
      if (type === LLM_MESSAGES.AUTO_RULE && suggestRule) {
        const { pageUrl, tabId } = message as { pageUrl: string; tabId: number };
        void suggestRule(pageUrl, tabId).then(
          () => sendResponse(null),
          () => sendResponse(null),
        );
        return true;
      }
      if (type === LLM_MESSAGES.AUTO_EXTRACT) {
        autoExtract((_sender as { tab?: { id?: number } } | undefined)?.tab?.id, message as Record<string, unknown>);
        return false;
      }
      return false;
    },
  };
}

export type LlmBackground = ReturnType<typeof createLlmBackground>;
