// AI가 추정한 논문 서지(PLAN.md 11.6의 1, 5.4). 결정론적으로 얻지 못한 칸만 채운다.
// 고친 값(user-edits)과 같은 모양·열쇠·한도로 session에 따로 둔다. 얹는 순서: 페이지 → Crossref → AI 추정(빈 칸만) → 고친 값.
// 열쇠는 원래 제목으로 만든다(paperKeyOf). AI 추정은 제목이 빈 컨텍스트에서 나오므로 열쇠에 제목이 없다. 나중에 페이지에서
// 진짜 제목을 읽으면 열쇠가 바뀌어 추정이 따라가지 않는다(다른 논문에 새는 쪽보다 안전하다).
// core/llm을 가져오지 않는다(다운로드 결정 경로가 쓴다, 11.2).
import {
  EDITABLE_PAPER_FIELDS,
  parseUserEdits,
  parseUserEditsMap,
  putUserEdits,
  type EditablePaperField,
  type UserEdits,
  type UserEditsMap,
} from './user-edits';

export const LLM_ESTIMATES_STORAGE_KEY = 'paperRenameLlmEstimates';

export type LlmEstimates = UserEdits;
/** 5.11: 어느 쪽 모델이 만든 추정인가(내장이면 팝업이 "외부 모델로 다시 시도"를 보인다) */
export type EstimateProvider = 'builtin' | 'external';
export type LlmEstimatesMap = Record<string, UserEditsMap[string] & { provider?: EstimateProvider }>;

export const isEstimateProvider = (value: unknown): value is EstimateProvider =>
  value === 'builtin' || value === 'external';

export const parseLlmEstimates: (value: unknown) => LlmEstimates | null = parseUserEdits;

/** 저장소에서 읽은 묶음. 고친 값과 같은 검사에 만든 쪽(provider)을 더한다 */
export function parseLlmEstimatesMap(value: unknown): LlmEstimatesMap {
  const map: LlmEstimatesMap = parseUserEditsMap(value);
  const raw = value && typeof value === 'object' ? (value as Record<string, { provider?: unknown }>) : {};
  for (const key of Object.keys(map)) {
    const provider = raw[key]?.provider;
    if (isEstimateProvider(provider)) (map[key] as LlmEstimatesMap[string]).provider = provider;
  }
  return map;
}

export function putLlmEstimate(
  map: LlmEstimatesMap,
  key: string,
  estimate: LlmEstimates,
  now: number,
  provider?: EstimateProvider,
): LlmEstimatesMap {
  const next: LlmEstimatesMap = putUserEdits(map, key, estimate, now);
  if (next[key] && provider) next[key] = { ...(next[key] as LlmEstimatesMap[string]), provider };
  return next;
}

type MetadataLike = Record<string, unknown>;

function isEmpty(value: unknown): boolean {
  return Array.isArray(value) ? value.length === 0 : !String(value ?? '').trim();
}

/** 메타데이터의 빈 칸만 추정값으로 채운 사본과 채운 칸 목록. 값이 있는 칸은 그대로 둔다 */
export function applyLlmEstimates<T extends MetadataLike>(
  metadata: T,
  estimates: LlmEstimates | null | undefined,
): { metadata: T; filled: EditablePaperField[] } {
  if (!estimates) return { metadata, filled: [] };
  const next: MetadataLike = { ...metadata };
  const filled: EditablePaperField[] = [];
  for (const field of EDITABLE_PAPER_FIELDS) {
    const value = estimates[field];
    if (value === undefined || isEmpty(value) || !isEmpty(next[field])) continue;
    next[field] = value;
    filled.push(field);
  }
  return { metadata: next as T, filled };
}
