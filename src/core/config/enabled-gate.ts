// 콘텐츠 스크립트의 켜짐 판정 (3.10). 콘텐츠 스크립트에는 zod를 넣지 않으므로(S9) 통합 설정에서 켜짐 값만 직접 읽는다.
// 통합 설정(settings)이 아직 없으면 옛 키(paperRenameSettings·archReportSettings)의 enabled를 본다.
// 백그라운드(core/config/runtime-settings)와 같은 규칙이다: 옛 값이 false일 때만 꺼짐.

import { DISABLED_SITES_KEY } from '../sites/site-preferences';

export const GATE_KEYS = {
  settings: 'settings',
  paper: 'paperRenameSettings',
  report: 'archReportSettings',
} as const;

export type Side = 'paper' | 'report';

/** 이 기능의 켜짐을 정하는 데 읽을 저장소 키 */
export function gateKeys(side: Side): string[] {
  return [GATE_KEYS.settings, GATE_KEYS[side], DISABLED_SITES_KEY];
}

/** 저장소에서 읽은 값으로 켜짐 여부를 정한다. 저장소를 못 읽었으면 켜진 것으로 본다. */
export function enabledFrom(items: Record<string, unknown> | null | undefined, side: Side): boolean {
  const unified = items?.[GATE_KEYS.settings] as { enabled?: Record<string, unknown> } | undefined;
  const value = unified && typeof unified === 'object' ? unified.enabled?.[side] : undefined;
  if (typeof value === 'boolean') return value;
  const legacy = items?.[GATE_KEYS[side]] as { enabled?: unknown } | undefined;
  return !(legacy && typeof legacy === 'object' && legacy.enabled === false);
}

/** 바뀐 키 중에 켜짐 판정에 쓰는 키가 있는가 */
export function touchesGate(changes: Record<string, unknown> | null | undefined, side: Side): boolean {
  return gateKeys(side).some((key) => Boolean(changes && Object.hasOwn(changes, key)));
}
