// 폴더 정리의 이름 정하기(PLAN.md 12.4, 6.5). 순수 함수만 둔다(화면 미리보기와 실행이 같이 쓴다).
// 6.1 실측: APFS는 대소문자·NFC/NFD가 달라도 같은 파일을 찾고, move()·create:true는 같은 이름이 있으면 경고 없이 덮어쓴다.
// 그래서 같은 이름인지는 늘 우리가 NFC + 대소문자 무시로 본다. 옮기는 파일 자신은 비교에서 뺀다.
import { FILENAME_LENGTH, sanitizePaperFilenameBase } from '../format/filename';
import { stripPaperExtension } from '../format/file-name-parts';
import { byteLength, truncateToByteLength, truncateToUnits } from '../format/sanitize';

/** 같은 이름인지 볼 때의 열쇠 */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

export interface NameLimits {
  /** 확장자를 포함한 파일 이름의 문자 수 상한(설정 maxFilenameLength) */
  maxChars: number;
  /** 확장자를 포함한 UTF-8 바이트 상한. 0이면 보지 않는다(Windows) */
  maxBytes: number;
}

export const PDF_EXTENSION = '.pdf';

function clampChars(value: number): number {
  return Number.isFinite(value) && value >= FILENAME_LENGTH.min
    ? Math.min(FILENAME_LENGTH.max, Math.floor(value))
    : FILENAME_LENGTH.default;
}

/** 이름 본문을 상한에 맞춰 자른다(뒤에 붙일 것까지 셈한다) */
function fitStem(stem: string, tail: string, limits: NameLimits): string {
  let text = truncateToUnits(stem, Math.max(1, clampChars(limits.maxChars) - tail.length));
  if (limits.maxBytes > 0) text = truncateToByteLength(text, Math.max(1, limits.maxBytes - byteLength(tail)));
  return text.replace(/[. ]+$/, '').trim();
}

/**
 * 사용자가 고친 이름(또는 지은 이름)을 파일 이름으로: 금지 문자 정리·길이 상한·확장자 `.pdf`. 쓸 수 없으면 null.
 * 끝의 `.pdf`는 떼고 다시 붙인다(대소문자는 소문자로).
 */
export function normalizeNewName(input: string, limits: NameLimits): string | null {
  const stem = stripPaperExtension(String(input || '').trim());
  const base = sanitizePaperFilenameBase(
    stem,
    clampChars(limits.maxChars) - PDF_EXTENSION.length,
    limits.maxBytes > 0 ? limits.maxBytes - PDF_EXTENSION.length : 0,
  );
  return base ? `${base}${PDF_EXTENSION}` : null;
}

/** `이름 (n).pdf`. 상한을 넘으면 본문을 줄인다 */
export function withCounter(name: string, n: number, limits: NameLimits): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  const tail = ` (${n})${extension}`;
  return `${fitStem(stem, tail, limits)}${tail}`;
}

/** 이미 있는 이름(열쇠)과 겹치지 않는 이름. 겹치면 ` (2)`부터 붙인다 */
export function uniqueName(desired: string, taken: ReadonlySet<string>, limits: NameLimits): string {
  if (!taken.has(nameKey(desired))) return desired;
  for (let n = 2; n < 10_000; n++) {
    const candidate = withCounter(desired, n, limits);
    if (!taken.has(nameKey(candidate))) return candidate;
  }
  throw new Error('no free name');
}

export interface PlanItem {
  id: string;
  /** 같은 폴더인지(폴더마다 따로 겹침을 본다) */
  dirKey: string;
  /** 디스크에 있는 지금 이름 */
  current: string;
  /** 바꾸고 싶은 이름(정리한 뒤). null이면 바꾸지도 옮기지도 않는다(옮기기만 하려면 지금 이름을 넣는다) */
  desired: string | null;
  /** 옮길 폴더(6.6). dirKey와 다를 때만 옮긴다 */
  toKey?: string;
}

export type PlannedName =
  | { id: string; status: 'rename'; name: string; counter: boolean; toKey?: string }
  | { id: string; status: 'unchanged' }
  | { id: string; status: 'skip' };

/**
 * 묶음 미리보기: 폴더마다 지금 있는 모든 이름 + 앞 줄에서 정한 새 이름과 겹치지 않게 한다(자기 지금 이름은 뺀다).
 * 실행은 여기서 정한 이름을 원하는 이름으로 삼고 그때 폴더를 다시 읽어 한 번 더 본다.
 * 대소문자·정규화만 다른 이름은 바꾸지 않는다(그런 move()를 APFS에서 하는지 확인하지 않았다, 12.1 결과).
 * 다른 폴더로 옮기면(6.6) 옮길 폴더의 이름들과 견준다(자기 이름도 거기서는 남의 것이다). 떠나는 파일의 이름은 비워 주지 않는다(실행 차례와 무관하게 안전).
 */
export function planNames(
  items: readonly PlanItem[],
  existing: ReadonlyMap<string, readonly string[]>,
  limits: NameLimits,
): PlannedName[] {
  const taken = new Map<string, Set<string>>();
  const takenIn = (dirKey: string) => {
    let set = taken.get(dirKey);
    if (!set) {
      set = new Set((existing.get(dirKey) ?? []).map(nameKey));
      taken.set(dirKey, set);
    }
    return set;
  };
  return items.map((item): PlannedName => {
    if (item.desired === null) return { id: item.id, status: 'skip' };
    const self = nameKey(item.current);
    const moving = item.toKey !== undefined && item.toKey !== item.dirKey;
    if (!moving && nameKey(item.desired) === self) return { id: item.id, status: 'unchanged' };
    const set = takenIn(moving ? (item.toKey as string) : item.dirKey);
    const others = new Set(set);
    if (!moving) others.delete(self);
    const name = uniqueName(item.desired, others, limits);
    set.add(nameKey(name));
    return {
      id: item.id,
      status: 'rename',
      name,
      counter: name !== item.desired,
      ...(moving ? { toKey: item.toKey } : {}),
    };
  });
}
