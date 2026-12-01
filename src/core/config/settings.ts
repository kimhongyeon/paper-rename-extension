// 통합 설정 (PLAN.md 9.4, 3.7). sync:settings 한 항목에 두 기능의 설정을 함께 둔다.
// 9.4와 다른 점(D5, 2026-12-01 사용자 결정): 켜짐 여부는 하나로 합치지 않고 논문·보고서 두 스위치로 둔다.
// 한쪽만 꺼 둔 사용자의 선택을 지키기 위해서다(합치면 꺼 둔 쪽이 다시 켜질 수 있다).
// legacy 평면 설정(괄호 모드·쪽수·학과 표시)은 프리셋(템플릿)에 흡수됐다(9.2). 그래서 여기에는 없다.
// 9.4와 다른 점(3.11): 허용 사이트는 여기 두지 않는다. 2.10의 sync:allowedSites 키 하나가 원본이다(백그라운드의 등록·권한
// 흐름과 콘텐츠 스크립트가 그 키를 본다). 3.7~3.10에 저장된 설정의 allowedSites 사본은 읽을 때 버려진다(zod가 모르는 키를 뺀다).
import { storage } from 'wxt/utils/storage';
import { z } from 'zod';

export const SETTINGS_KEY = 'sync:settings' as const;
export const SETTINGS_VERSION = 1;

export const MAX_FILENAME_LENGTH = { min: 40, max: 240, default: 180 } as const;

export const settingsSchema = z.object({
  enabled: z.object({ paper: z.boolean(), report: z.boolean() }),
  maxFilenameLength: z.number().int().min(MAX_FILENAME_LENGTH.min).max(MAX_FILENAME_LENGTH.max),
  downloadFolder: z.string().max(200),
  useCrossref: z.boolean(),
  activePreset: z.object({ paper: z.string().min(1).max(100), report: z.string().min(1).max(100) }),
  uiLocale: z.enum(['auto', 'ko', 'en']),
  theme: z.enum(['system', 'light', 'dark']),
});

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  enabled: { paper: true, report: true },
  maxFilenameLength: MAX_FILENAME_LENGTH.default,
  downloadFolder: '',
  useCrossref: false,
  activePreset: { paper: 'builtin:default', report: 'builtin:report-citation' },
  uiLocale: 'auto',
  theme: 'system',
};

/** 저장소의 값을 검사한다. 맞지 않으면 null. */
export function parseSettings(value: unknown): Settings | null {
  const result = settingsSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** WXT 저장소 항목. 값이 없거나 깨졌으면 기본값. */
export const settingsItem = storage.defineItem<Settings>(SETTINGS_KEY, {
  fallback: DEFAULT_SETTINGS,
  version: SETTINGS_VERSION,
});

export async function readSettings(): Promise<Settings> {
  return parseSettings(await settingsItem.getValue()) ?? DEFAULT_SETTINGS;
}
