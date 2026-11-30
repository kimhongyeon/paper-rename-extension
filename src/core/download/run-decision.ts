// 한쪽(논문 또는 보고서)의 파일명 결정을 안전하게 실행한다.
// 두 확장이 따로 있던 시절 coop.js의 decide()가 해 주던 일을 옮겼다(값은 원본과 같다).
import { validSuggestion, type FilenameSuggestion } from './suggestion';

/** 원본 legacy 결정 함수의 모양: 결과를 콜백으로 한 번 알린다. */
export type LegacyDecide<TItem> = (item: TItem, done: (suggestion?: unknown) => void) => void;

/** 각 쪽의 자체 결정 상한(원본 DECIDE_BUDGET_MS 3500 + 여유 300). */
export const DECIDE_GUARD_MS = 3800;

/**
 * 결정 함수를 실행하고 검사를 통과한 제안을 돌려준다.
 * - 상한 시간 안에 답이 없으면 제안 없음(undefined)
 * - 결정 함수가 예외를 던지면 제안 없음
 * - 콜백이 여러 번 불려도 처음 값만 쓴다
 */
export function runDecision<TItem>(
  decide: LegacyDecide<TItem>,
  item: TItem,
  guardMs: number = DECIDE_GUARD_MS,
): Promise<FilenameSuggestion | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve(validSuggestion(value) ?? undefined);
    };
    const guard = setTimeout(() => settle(undefined), guardMs);
    try {
      decide(item, settle);
    } catch {
      // 결정 함수의 오류로 다운로드를 붙잡지 않는다. 제안 없이 진행한다.
      settle(undefined);
    }
  });
}
