// 사용자가 학습시킨 사이트 어댑터 (PLAN.md 11.6의 2, 5.5).
// 받은 어댑터는 내장 어댑터와 다르게 다룬다. 모델·사용자는 `fields`와 `labels`만 준다. 나머지(id·종류·도메인)는 확장이 정한다.
// - 그래서 match(문서 흔적으로 다른 사이트에서도 골라질 수 있다)·pages·download(anyHost로 모든 보고서 사이트의 컨트롤을
//   가로챌 수 있다, 4.7의 주의)·modules·defaults는 받은 어댑터에 생길 수 없다.
// - 정규식(pattern·strip)도 받지 않는다. 페이지가 이끈 모델이 만든 정규식을 콘텐츠 스크립트에서 돌리면 ReDoS가 된다
//   (4.5의 "받기 전에 할 일"을 받는 칸을 없애는 쪽으로 닫았다).
// - 선택자는 다른 논문 페이지에서도 맞을 모양만 받는다: 순번(:nth-*)·가상 클래스, 숫자가 이어진 id·클래스·속성 값은
//   이 페이지에만 맞기 쉽다.
// 콘텐츠 스크립트·백그라운드·화면 모두 쓴다: zod를 가져오지 않는다.
import type { AdapterField, FieldRule, SiteAdapter } from './adapter';
import { cleanLabel } from '../extract/text';

/** 학습으로 읽을 수 있는 칸(논문 서지) */
export const LEARNABLE_FIELDS = [
  'title',
  'subtitle',
  'author',
  'containerTitle',
  'volume',
  'issue',
  'page',
  'publisher',
  'year',
  'DOI',
] as const satisfies readonly AdapterField[];
export type LearnableField = (typeof LEARNABLE_FIELDS)[number];

/** 사이트 몇 개까지 기억하는가 */
export const USER_ADAPTERS_MAX = 50;
export const USER_ADAPTER_SELECTOR_MAX = 200;
/** 칸 하나의 규칙 수 */
export const USER_ADAPTER_RULES_MAX = 3;
export const USER_ADAPTER_LABELS_MAX = 30;
export const USER_ADAPTER_LABEL_MAX = 40;
/** 글자 대신 읽을 수 있는 속성 */
export const USER_ADAPTER_ATTRS = ['content', 'title', 'datetime', 'href', 'value', 'alt'] as const;

/** 저장하는 모양: 모델·사용자가 정하는 부분만 */
export interface LearnedAdapter {
  fields?: Partial<Record<LearnableField, FieldRule[]>>;
  labels?: Record<string, LearnableField>;
}

export interface StoredUserAdapter extends LearnedAdapter {
  host: string;
  at: number;
}
export type UserAdapterMap = Record<string, StoredUserAdapter>;

export type LearnedResult = { ok: true; adapter: LearnedAdapter } | { ok: false; errors: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isLearnable = (value: unknown): value is LearnableField =>
  typeof value === 'string' && (LEARNABLE_FIELDS as readonly string[]).includes(value);

const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/;

/** 어댑터를 둘 수 있는 호스트(소문자 도메인, IP·localhost 아님) */
export function isUserAdapterHost(host: unknown): host is string {
  return typeof host === 'string' && host.length <= 253 && HOST_RE.test(host);
}

/** 페이지 주소의 호스트(어댑터 열쇠). 정할 수 없으면 빈 문자열 */
export function userAdapterHostOf(pageUrl: unknown): string {
  try {
    const url = new URL(String(pageUrl ?? ''));
    if (!/^https?:$/.test(url.protocol)) return '';
    return isUserAdapterHost(url.hostname) ? url.hostname : '';
  } catch {
    return '';
  }
}

/**
 * 다른 논문 페이지에서도 맞을 모양의 선택자인가. 문법은 보지 않는다(잘못된 선택자는 값이 없는 것으로 본다, adapter-fields).
 * 거부: 가상 클래스·요소(:nth-child, :contains …), 숫자가 셋 이상 이어진 이름·값(#art-48213), 속성 값에 든 긴 글자,
 * 쉼표로 여러 선택자를 이은 것(규칙 목록으로 나눈다), 너무 긴 것.
 */
export function isStableSelector(selector: unknown): selector is string {
  if (typeof selector !== 'string') return false;
  const value = selector.trim();
  if (!value || value.length > USER_ADAPTER_SELECTOR_MAX) return false;
  if (/[:,\\{}@;]/.test(value)) return false;
  if (/\d{3,}/.test(value)) return false;
  for (const match of value.matchAll(/\[[^\]]*=\s*["']?([^"'\]]*)["']?\s*\]/g)) {
    if ((match[1] ?? '').length > 40) return false;
  }
  return true;
}

/**
 * 페이지를 가리키는 표지(클래스·id·속성)가 있는 선택자인가. 표지 없는 태그 줄(`div h1`, `h1`)은 같은 사이트의 첫 화면·
 * 목록·소개 페이지에도 맞기 쉬워, 논문 페이지인지의 근거로는 쓰지 않는다(값 읽기에는 쓴다).
 */
export function isAnchoredSelector(selector: string): boolean {
  return /[.#[]/.test(selector);
}

function checkRule(rule: unknown, at: string, errors: string[]): FieldRule | null {
  if (!isObject(rule)) {
    errors.push(`${at}: 객체여야 한다`);
    return null;
  }
  const extra = Object.keys(rule).filter((key) => !['selector', 'attr', 'all'].includes(key));
  if (extra.length) errors.push(`${at}: 받지 않는 칸 ${extra.join(', ')}`);
  if (!isStableSelector(rule.selector)) errors.push(`${at}.selector: 다른 페이지에도 맞을 선택자가 아니다`);
  if (rule.attr !== undefined && !(USER_ADAPTER_ATTRS as readonly unknown[]).includes(rule.attr))
    errors.push(`${at}.attr: ${USER_ADAPTER_ATTRS.join('·')} 중 하나`);
  if (rule.all !== undefined && typeof rule.all !== 'boolean') errors.push(`${at}.all: 참/거짓`);
  if (extra.length || !isStableSelector(rule.selector)) return null;
  return {
    selector: (rule.selector as string).trim(),
    ...(typeof rule.attr === 'string' ? { attr: rule.attr } : {}),
    ...(rule.all === true ? { all: true } : {}),
  };
}

/** 라벨 글자 정리(공백을 빼고 끝의 콜론을 뗀다). 표 라벨 읽기(collectFactsFromDocument)의 열쇠와 같은 모양이다 */
export const normalizeLabel = (label: string): string => cleanLabel(label);

/** 모델·사용자가 준 fields·labels를 검사한다. 하나라도 틀리면 쓰지 않는다. 읽을 칸이 하나도 없어도 쓰지 않는다. */
export function checkLearnedAdapter(raw: unknown): LearnedResult {
  const errors: string[] = [];
  if (!isObject(raw)) return { ok: false, errors: ['객체여야 한다'] };
  const extra = Object.keys(raw).filter((key) => key !== 'fields' && key !== 'labels');
  if (extra.length) errors.push(`받지 않는 칸 ${extra.join(', ')}`);
  const adapter: LearnedAdapter = {};

  if (raw.fields !== undefined) {
    if (!isObject(raw.fields)) errors.push('fields: 객체여야 한다');
    else {
      const fields: NonNullable<LearnedAdapter['fields']> = {};
      for (const [key, rules] of Object.entries(raw.fields)) {
        if (!isLearnable(key)) {
          errors.push(`fields.${key}: 학습할 수 없는 칸`);
          continue;
        }
        if (!Array.isArray(rules) || !rules.length || rules.length > USER_ADAPTER_RULES_MAX) {
          errors.push(`fields.${key}: 규칙 1~${USER_ADAPTER_RULES_MAX}개`);
          continue;
        }
        const checked = rules.map((rule, index) => checkRule(rule, `fields.${key}[${index}]`, errors));
        if (checked.every(Boolean)) fields[key] = checked as FieldRule[];
      }
      if (Object.keys(fields).length) adapter.fields = fields;
    }
  }

  if (raw.labels !== undefined) {
    if (!isObject(raw.labels)) errors.push('labels: 객체여야 한다');
    else {
      const entries = Object.entries(raw.labels);
      if (entries.length > USER_ADAPTER_LABELS_MAX) errors.push(`labels: ${USER_ADAPTER_LABELS_MAX}개까지`);
      const labels: Record<string, LearnableField> = {};
      for (const [label, field] of entries) {
        const name = normalizeLabel(label);
        if (!name || name.length > USER_ADAPTER_LABEL_MAX)
          errors.push(`labels.${label}: 1~${USER_ADAPTER_LABEL_MAX}자`);
        else if (!isLearnable(field)) errors.push(`labels.${label}: 학습할 수 없는 칸`);
        else labels[name] = field;
      }
      if (Object.keys(labels).length) adapter.labels = labels;
    }
  }

  if (!errors.length && !adapter.fields && !adapter.labels) errors.push('읽을 칸이 없다');
  if (errors.length) return { ok: false, errors };
  // 공용 검사(adapter-validate)는 여기서 부르지 않는다: 콘텐츠 스크립트에 검사기가 들어가 커진다(4.6에서 뺐다).
  // 이 검사가 받는 모양은 공용 검사보다 좁다(통과한 것이 공용 검사도 통과함을 테스트가 본다).
  return { ok: true, adapter };
}

/** 저장한 학습 어댑터 → 추출기가 읽는 SiteAdapter. id·종류·도메인은 확장이 정한다 */
export function toSiteAdapter(host: string, adapter: LearnedAdapter): SiteAdapter {
  return {
    id: `user-${host.replace(/\./g, '-')}`,
    kind: 'paper',
    domains: [host],
    ...(adapter.fields ? { fields: adapter.fields } : {}),
    ...(adapter.labels ? { labels: adapter.labels } : {}),
  };
}

/** 저장소에서 읽은 묶음을 검사한다. 맞지 않는 항목은 버린다 */
export function parseUserAdapterMap(value: unknown): UserAdapterMap {
  const map: UserAdapterMap = Object.create(null);
  if (!isObject(value)) return map;
  for (const [host, entry] of Object.entries(value)) {
    if (!isUserAdapterHost(host) || !isObject(entry)) continue;
    const at = Number(entry.at);
    const checked = checkLearnedAdapter({
      ...(entry.fields !== undefined ? { fields: entry.fields } : {}),
      ...(entry.labels !== undefined ? { labels: entry.labels } : {}),
    });
    if (checked.ok && Number.isFinite(at)) map[host] = { host, ...checked.adapter, at };
  }
  return map;
}

/** 묶음에 하나를 넣거나(adapter가 있으면) 지운다. 상한을 넘으면 오래된 것부터 지운다. 새 객체를 돌려준다 */
export function putUserAdapter(
  map: UserAdapterMap,
  host: string,
  adapter: LearnedAdapter | null,
  now: number,
): UserAdapterMap {
  const next: UserAdapterMap = Object.assign(Object.create(null), map);
  delete next[host];
  if (adapter) next[host] = { host, ...adapter, at: now };
  const hosts = Object.keys(next).sort((a, b) => (next[a] as StoredUserAdapter).at - (next[b] as StoredUserAdapter).at);
  for (const old of hosts.slice(0, Math.max(0, hosts.length - USER_ADAPTERS_MAX))) delete next[old];
  return next;
}
