// llm-run 메시지 처리(PLAN.md 11.3, 5.1): 작업을 찾고, 입력을 그 작업의 스키마로 보고, 사용자 실행으로 LlmClient를 부르고,
// 후처리한다. 실행 계기(trigger)는 메시지에서 읽지 않는다: 확장 페이지의 버튼으로만 오는 메시지라 늘 'user'다.
import type { LlmClient, LlmFailureReason } from './client';
import type { LlmProviderId } from './provider';
import type { LlmTask } from './tasks/task';

export type LlmRunReason = LlmFailureReason | 'unknown-task' | 'invalid-input';
export type LlmRunResponse =
  { ok: true; value: unknown; provider: LlmProviderId } | { ok: false; reason: LlmRunReason };

export interface LlmRunPayload {
  task: string;
  input: unknown;
  prefer?: 'default' | 'external' | 'builtin';
  /** 6.4: llm-cancel로 멈출 때 쓰는 ID */
  runId?: string;
}

export async function runLlmTask(
  client: LlmClient,
  tasks: readonly LlmTask[],
  payload: LlmRunPayload,
  signal?: AbortSignal,
  /** 메시지(llm-run)는 늘 사용자 실행이다. 자동 실행(5.4)만 백그라운드가 'auto'로 부른다 */
  trigger: 'user' | 'auto' = 'user',
  takeRetrySlot?: () => Promise<boolean>,
): Promise<LlmRunResponse> {
  const task = tasks.find((candidate) => candidate.name === payload.task);
  if (!task) return { ok: false, reason: 'unknown-task' };
  const input = task.input.safeParse(payload.input);
  if (!input.success) return { ok: false, reason: 'invalid-input' };
  const images = task.images?.(input.data) ?? [];
  const prefer = task.provider === 'external' ? 'external' : payload.prefer;
  const postProcess = task.postProcess;
  const retryBuiltinIf =
    postProcess && (task.name === 'extract-bib' || task.name === 'pdf-bib')
      ? (value: unknown) => postProcess(value, input.data) === null
      : undefined;
  const result = await client.generateObject({
    ...(takeRetrySlot ? { takeRetrySlot } : {}),
    ...(retryBuiltinIf ? { retryBuiltinIf } : {}),
    task: task.name,
    trigger,
    schema: task.output,
    ...(task.builtinConstraint ? { builtinConstraint: task.builtinConstraint(input.data) } : {}),
    system: task.system,
    prompt: task.buildPrompt(input.data),
    ...(images.length ? { images } : {}),
    ...(prefer ? { prefer } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!result.ok) return result;
  const value = task.postProcess ? task.postProcess(result.value, input.data) : result.value;
  if (value === null || value === undefined) return { ok: false, reason: 'invalid-output' };
  return { ok: true, value, provider: result.provider };
}
