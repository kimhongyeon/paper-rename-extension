// 서비스 워커의 LLM 쪽(PLAN.md 11.3, 5.1). llm-status(쓸 수 있는지)와 llm-run(작업 실행)을 받는다.
// 관문(messaging/guard)이 확장 페이지에서 온 메시지만 넘긴다. 다운로드 파일명 결정 경로와는 닿지 않는다(11.2).
import type { LlmClient } from '../llm/client';
import { runLlmTask, type LlmRunPayload } from '../llm/run-task';
import type { LlmTask } from '../llm/tasks/task';
import { LLM_MESSAGES } from '../messaging/messages';

type SendResponse = (response: unknown) => void;

export interface LlmBackgroundOptions {
  client: LlmClient;
  tasks: readonly LlmTask[];
}

export function createLlmBackground({ client, tasks }: LlmBackgroundOptions) {
  return {
    onMessage(message: unknown, _sender: unknown, sendResponse: SendResponse): boolean {
      const type = (message as { type?: unknown }).type;
      if (type === LLM_MESSAGES.STATUS) {
        client.status().then(sendResponse, () => sendResponse({ available: false, provider: null, reason: 'error' }));
        return true;
      }
      if (type === LLM_MESSAGES.RUN) {
        runLlmTask(client, tasks, message as LlmRunPayload).then(sendResponse, () =>
          sendResponse({ ok: false, reason: 'error' }),
        );
        return true;
      }
      return false;
    },
  };
}

export type LlmBackground = ReturnType<typeof createLlmBackground>;
