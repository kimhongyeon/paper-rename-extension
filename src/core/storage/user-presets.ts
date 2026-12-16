// 사용자 프리셋 저장소 (PLAN.md 9.3, 3.6).
// - 프리셋 하나를 키 하나에 둔다: sync:preset:<uuid>. 목록은 sync:presetIndex(ID 배열). storage.sync 항목당 8KB 한도를 피한다.
// - 최대 50개(sync 전체 한도 약 100KB·항목 512개). 저장 실패(용량 초과 등)는 결과로 돌려줘 화면이 알리게 한다.
// - 읽을 때도 스키마로 검사해 맞지 않는 항목은 건너뛴다.
// - 가져오기·내보내기: JSON 파일(형식 paper-rename-presets, 버전 1). 가져온 프리셋에는 새 ID를 붙인다.
// legacy 저장(paperRenameCustomPresets)은 3.7의 마이그레이션이 이 형식으로 옮긴다.
import { storage } from 'wxt/utils/storage';
import type { Template } from '../format/template';
import { parseTemplate, PRESET_FILE_FORMAT, PRESET_FILE_VERSION, presetFileSchema } from '../format/template-schema';

export const PRESET_INDEX_KEY = 'sync:presetIndex' as const;
export const USER_PRESETS_MAX = 50;
/** storage.sync 항목 하나의 한도(QUOTA_BYTES_PER_ITEM 8192, 키 포함)보다 여유 있게 */
export const USER_PRESET_MAX_BYTES = 8000;
/** 가져올 파일 크기 상한 */
export const PRESET_FILE_MAX_BYTES = 1_000_000;

export type PresetKey = `sync:preset:${string}`;
export const presetKey = (id: string): PresetKey => `sync:preset:${id.replace(/^user:/, '')}`;

export type SaveResult =
  | { ok: true; preset: Template }
  | { ok: false; reason: 'invalid' | 'limit' | 'too-large' | 'quota' | 'storage'; message?: string };

function newUserId(): string {
  return `user:${crypto.randomUUID()}`;
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function isQuotaError(error: unknown): boolean {
  return /quota|QUOTA_BYTES|MAX_ITEMS|MAX_WRITE_OPERATIONS/i.test(
    String((error as { message?: string })?.message ?? error),
  );
}

async function readIndex(): Promise<string[]> {
  const value = await storage.getItem<unknown>(PRESET_INDEX_KEY);
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string').slice(0, USER_PRESETS_MAX)
    : [];
}

// 같은 화면이나 워커에서 동시에 목록을 갱신할 때 앞선 변경을 덮어쓰지 않는다.
let mutations: Promise<unknown> = Promise.resolve();
function queueMutation<T>(operation: () => Promise<T>): Promise<T> {
  const result = mutations.then(operation);
  mutations = result.catch(() => undefined);
  return result;
}

/** 저장된 사용자 프리셋(목록 순서). 검사에 걸리는 항목은 건너뛴다. */
export async function listUserPresets(): Promise<Template[]> {
  const ids = await readIndex();
  if (!ids.length) return [];
  const items = await storage.getItems(ids.map(presetKey));
  return items.map((item) => parseTemplate(item.value)).filter((preset): preset is Template => preset !== null);
}

/** 프리셋을 저장한다. id가 user:로 시작하는 기존 프리셋이면 덮어쓰고, 아니면 새 ID를 붙인다. */
export async function saveUserPreset(input: unknown): Promise<SaveResult> {
  const parsed = parseTemplate(
    input && typeof input === 'object'
      ? { ...(input as object), id: (input as { id?: unknown }).id ?? 'pending' }
      : input,
  );
  if (!parsed) return { ok: false, reason: 'invalid' };
  return queueMutation(() => saveParsedPreset(parsed));
}

async function saveParsedPreset(parsed: Template): Promise<SaveResult> {
  try {
    const ids = await readIndex();
    const existing = parsed.id.startsWith('user:') && ids.includes(parsed.id);
    const preset: Template = { ...parsed, id: existing ? parsed.id : newUserId() };
    if (!existing && ids.length >= USER_PRESETS_MAX) return { ok: false, reason: 'limit' };
    if (byteLength(preset) > USER_PRESET_MAX_BYTES) return { ok: false, reason: 'too-large' };
    await storage.setItem(presetKey(preset.id), preset);
    if (!existing) {
      try {
        await storage.setItem(PRESET_INDEX_KEY, [...ids, preset.id]);
      } catch (error) {
        // 목록에 못 넣었으면 방금 쓴 항목도 지워 고아 항목을 남기지 않는다.
        await storage.removeItem(presetKey(preset.id)).catch(() => undefined);
        throw error;
      }
    }
    return { ok: true, preset };
  } catch (error) {
    const message = String((error as { message?: string })?.message ?? error);
    return { ok: false, reason: isQuotaError(error) ? 'quota' : 'storage', message };
  }
}

/** 목록 삭제가 성공한 뒤 항목 정리만 실패할 수 있으므로 두 결과를 구분한다. */
export async function deleteUserPreset(id: string): Promise<{ cleaned: boolean }> {
  return queueMutation(() => deletePreset(id));
}

async function deletePreset(id: string): Promise<{ cleaned: boolean }> {
  const ids = await readIndex();
  await storage.setItem(
    PRESET_INDEX_KEY,
    ids.filter((other) => other !== id),
  );
  try {
    await storage.removeItem(presetKey(id));
    return { cleaned: true };
  } catch {
    return { cleaned: false };
  }
}

/** 내보낼 JSON 문자열 */
export function exportPresetsJson(presets: readonly Template[]): string {
  return `${JSON.stringify({ format: PRESET_FILE_FORMAT, version: PRESET_FILE_VERSION, presets }, null, 2)}\n`;
}

export interface ImportResult {
  presets: Template[];
  /** 건너뛴 항목(순번은 1부터)과 이유 */
  skipped: Array<{ index: number; reason: string }>;
  error?: 'too-large' | 'not-json' | 'not-preset-file';
}

/** 가져올 JSON을 검사한다(저장은 하지 않는다). 맞는 프리셋에는 새 user: ID를 붙인다. */
export function parsePresetsJson(text: string): ImportResult {
  if (new TextEncoder().encode(text).length > PRESET_FILE_MAX_BYTES) {
    return { presets: [], skipped: [], error: 'too-large' };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { presets: [], skipped: [], error: 'not-json' };
  }
  const file = presetFileSchema.safeParse(data);
  if (!file.success) return { presets: [], skipped: [], error: 'not-preset-file' };
  const presets: Template[] = [];
  const skipped: ImportResult['skipped'] = [];
  file.data.presets.forEach((raw, index) => {
    const preset = parseTemplate(raw);
    if (!preset) {
      skipped.push({ index: index + 1, reason: 'invalid' });
      return;
    }
    presets.push({ ...preset, id: newUserId() });
  });
  return { presets, skipped };
}

/** 가져온 프리셋을 차례로 저장한다. 상한·용량에 걸리면 거기서 멈추고 결과를 알린다. */
export async function importPresets(text: string): Promise<ImportResult & { saved: Template[]; failure?: SaveResult }> {
  const parsed = parsePresetsJson(text);
  const saved: Template[] = [];
  for (const preset of parsed.presets) {
    const result = await saveUserPreset(preset);
    if (!result.ok) return { ...parsed, saved, failure: result };
    saved.push(result.preset);
  }
  return { ...parsed, saved };
}
