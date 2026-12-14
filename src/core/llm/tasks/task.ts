// LLM 작업 정의(PLAN.md 11.3, 5.1). 작업마다 입력·출력 스키마, 시스템 프롬프트, 프롬프트 만들기(입력 줄이기 포함),
// 결과 후처리(길이 상한·파일명 정리 등, 11.2)를 한곳에 둔다. 팝업·옵션은 작업 이름과 입력만 llm-run으로 보낸다.
import type { z } from 'zod';
import type { LlmImage } from '../provider';

export interface LlmTask<I = unknown, O = unknown> {
  /** 'nl-preset' 등. llm-run 메시지의 task */
  name: string;
  /** 메시지로 받은 입력의 스키마. 맞지 않으면 모델을 부르지 않는다 */
  input: z.ZodType<I>;
  /** 모델 출력의 스키마(LlmClient가 검증한다) */
  output: z.ZodType<O>;
  /** 내장 모델이 생성할 때만 쓰는 제약. 결과 검증과 항목별 후처리는 공통 output을 따른다. */
  builtinConstraint?(input: I): z.ZodType<O>;
  system: string;
  /** 입력 → 사용자 프롬프트. 페이지 글은 untrusted()로 감싼다. 입력 한도를 넘지 않게 여기서 줄인다 */
  buildPrompt(input: I): string;
  /** 6.4: 이미지 입력(vision 제공자만. 아니면 래퍼가 no-vision으로 끝낸다) */
  images?(input: I): LlmImage[];
  /** 6.4: 'external'이면 메시지의 prefer와 상관없이 외부 모델만 쓴다(스캔본 OCR) */
  provider?: 'external';
  /** 검증을 통과한 출력의 후처리. null이면 쓸 수 없는 출력(invalid-output)이다 */
  postProcess?(value: O, input: I): O | null;
}

/** 작업 정의를 목록에 넣을 때 입력·출력 형을 지운다 */
export function defineTask<I, O>(task: LlmTask<I, O>): LlmTask {
  return task as unknown as LlmTask;
}
