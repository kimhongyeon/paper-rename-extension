// 파일명·폴더 이름 한 조각을 안전하게 만든다 (PLAN.md S6, B8).
// 논문·보고서 양쪽의 sanitizeFilenameBase가 공유하는 규칙이다. 두 쪽의 차이(금지 문자를 공백으로 바꿀지 지울지,
// 논문의 괄호 붙이기)는 옵션으로 받는다.

/** 보이지 않거나 표시 순서를 바꾸는 문자: C1 제어, 제로폭, 방향 표시·재정의·격리, 단어 결합자, BOM */
const INVISIBLE_CHARS = /[\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
/** C0 제어 문자. 일부러 제어 문자를 찾는 정규식이다. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F]/g;
/** Windows·macOS·리눅스 어디서든 파일명에 쓸 수 없는 문자 */
const FORBIDDEN_CHARS = /[<>:"/\\|?*]/g;
/** Windows 예약 이름. 확장자가 붙어도("CON.pdf") 예약이다. */
const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

export interface CleanOptions {
  /** 제어 문자와 금지 문자를 바꿀 문자열. 논문은 ' ', 보고서는 ''(원본 동작). */
  replacement?: string;
  /** 금지 문자를 바꾼 직후, 공백을 정리하기 전에 부르는 추가 처리(논문의 괄호 붙이기). */
  afterReplace?: (text: string) => string;
}

export interface FitOptions {
  /** UTF-16 단위 상한(Windows는 파일명 한 조각이 255 UTF-16 단위). */
  maxChars: number;
  /** UTF-8 바이트 상한(macOS·리눅스는 255바이트). 0이나 없으면 보지 않는다. */
  maxBytes?: number;
}

export function byteLength(value: unknown): number {
  return new TextEncoder().encode(String(value ?? '')).length;
}

/** 코드포인트 단위로 바이트 상한까지 자른다(멀티바이트 문자를 쪼개지 않는다). */
export function truncateToByteLength(value: unknown, maxBytes: number): string {
  const text = String(value ?? '');
  const limit = Math.max(0, Math.floor(Number(maxBytes) || 0));
  if (limit <= 0) return '';
  if (byteLength(text) <= limit) return text;
  let output = '';
  let used = 0;
  for (const char of text) {
    const size = byteLength(char);
    if (used + size > limit) break;
    output += char;
    used += size;
  }
  return output;
}

/** UTF-16 단위 상한까지 자르되 서로게이트 페어를 반쪽으로 남기지 않는다(B8). */
export function truncateToUnits(value: unknown, maxUnits: number): string {
  const text = String(value ?? '');
  const limit = Math.max(0, Math.floor(Number(maxUnits) || 0));
  if (text.length <= limit) return text;
  const sliced = text.slice(0, limit);
  const last = sliced.charCodeAt(sliced.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? sliced.slice(0, -1) : sliced;
}

export function isWindowsReservedName(name: string): boolean {
  return WINDOWS_RESERVED.test(name);
}

/**
 * 문자를 정리한다: NFC 정규화, 보이지 않는 문자 제거, 제어·금지 문자 치환, 공백 하나로,
 * 앞뒤의 점과 공백 제거(앞의 점은 숨김 파일이 되고 ".."은 상위 폴더가 된다. 뒤의 점은 Windows가 지운다).
 */
export function cleanFilenameText(value: unknown, options: CleanOptions = {}): string {
  const replacement = options.replacement ?? ' ';
  let text = String(value ?? '')
    .normalize('NFC')
    .replace(INVISIBLE_CHARS, '')
    .replace(CONTROL_CHARS, replacement)
    .replace(FORBIDDEN_CHARS, replacement);
  if (options.afterReplace) text = options.afterReplace(text);
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
    .replace(/[. ]+$/, '')
    .trim();
}

const BRACKETS = new Map([
  ['「', '」'],
  ['『', '』'],
  ['〈', '〉'],
  ['≪', '≫'],
  ['《', '》'],
  ['“', '”'],
  ['‘', '’'],
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['（', '）'],
  ['【', '】'],
]);

/** 원문에서 짝이 맞는 괄호만 대상으로, 바깥 괄호부터 닫을 자리를 확보한다. */
function closeTruncatedBrackets(name: string, prefix: string, maxChars: number, maxBytes: number): string {
  const stack: number[] = [];
  const pairs = new Map<number, number>();
  for (let i = 0; i < name.length; i++) {
    const char = name.charAt(i);
    const open = stack.at(-1);
    if (BRACKETS.has(char)) stack.push(i);
    else if (open !== undefined && BRACKETS.get(name.charAt(open)) === char) {
      pairs.set(open, i);
      stack.pop();
    }
  }

  let suffix = '';
  for (let i = 0; i < prefix.length; i++) {
    const close = pairs.get(i);
    if (close === undefined || close < prefix.length) continue;
    const next = name.charAt(close) + suffix;
    let shorter = truncateToUnits(prefix, maxChars - next.length);
    if (maxBytes > 0) shorter = truncateToByteLength(shorter, maxBytes - byteLength(next));
    shorter = shorter.trimEnd();
    // 괄호 안에 한 글자도 들어가지 않으면 앞 구분자까지 뺀다.
    if (shorter.length <= i + 1) return prefix.slice(0, i).replace(/[,·\s]+$/, '') + suffix;
    prefix = shorter;
    suffix = next;
  }
  return prefix + suffix;
}

/** 정리된 이름을 상한에 맞추고, 결과가 Windows 예약 이름이면 앞에 '_'를 붙인다. */
export function fitFilenameBase(name: string, options: FitOptions): string {
  let text = truncateToUnits(name, options.maxChars);
  const maxBytes = Number(options.maxBytes);
  if (Number.isFinite(maxBytes) && maxBytes > 0) text = truncateToByteLength(text, maxBytes);
  if (text.length < name.length) text = closeTruncatedBrackets(name, text, options.maxChars, maxBytes);
  text = text.replace(/[. ]+$/, '').trim();
  // 자르고 나서 예약 이름이 될 수도 있다("CONTEXT" → "CON"). '_'를 붙인 이름은 예약 이름이 아니다.
  return isWindowsReservedName(text) ? fitFilenameBase(`_${text}`, options) : text;
}

export function sanitizeFilenameBase(value: unknown, options: CleanOptions & FitOptions): string {
  const cleaned = cleanFilenameText(value, options);
  return cleaned ? fitFilenameBase(cleaned, options) : '';
}
