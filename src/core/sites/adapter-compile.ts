// 사이트 어댑터 컴파일 (PLAN.md 10.3, 4.5~4.6): 검사를 통과한 어댑터 데이터의 정규식을 RegExp로 바꾼다.
// 검사(오류 문구 포함)는 adapter-validate에 있다. 내장 어댑터는 테스트가 검사하므로 콘텐츠 스크립트는 여기만 가져온다(4.6, 크기).
// 사용자·LLM이 만든 어댑터는 반드시 adapter-validate의 compileAdapter로 받는다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import type { AdapterField, ControlRule, FieldRule, PatternSpec, SiteAdapter, UrlRule } from './adapter';

export type PageKind = 'main' | 'list' | 'detail' | 'viewer' | 'ignore';

export interface CompiledUrlRule {
  host?: RegExp;
  path?: RegExp;
  pathIs?: string[];
  query?: string[];
}

export interface CompiledFieldRule {
  selector: string;
  attr?: string;
  pattern?: RegExp;
  strip: RegExp[];
  all: boolean;
}

/** 컴파일한 다운로드 컨트롤 규칙(글자 패턴만 RegExp로) */
export interface CompiledControlRule extends Omit<ControlRule, 'text' | 'notText'> {
  text?: RegExp;
  notText?: RegExp;
}

/** 컴파일한 어댑터. 원래 데이터(spec)와 정규식으로 바꾼 규칙을 함께 둔다. */
export interface CompiledAdapter {
  spec: SiteAdapter;
  id: string;
  urls: CompiledUrlRule[];
  paths: RegExp[];
  titles: RegExp[];
  pages: Partial<Record<PageKind, CompiledUrlRule[]>>;
  fields: Partial<Record<AdapterField, CompiledFieldRule[]>>;
  controls: CompiledControlRule[];
  /** download.idPath(논문 번호가 든 경로) */
  idPath?: RegExp;
}

/** 패턴 하나(문자열이면 'i'). 검사를 통과한 값만 받는다 */
export function toRegExp(spec: PatternSpec): RegExp {
  return typeof spec === 'string' ? new RegExp(spec, 'i') : new RegExp(spec.re, spec.flags ?? '');
}

function urlRules(rules: UrlRule[] | undefined): CompiledUrlRule[] {
  return (rules || []).map((rule) => ({
    ...(rule.host !== undefined ? { host: toRegExp(rule.host) } : {}),
    ...(rule.path !== undefined ? { path: toRegExp(rule.path) } : {}),
    ...(rule.pathIs ? { pathIs: rule.pathIs.map((p) => p.toLowerCase()) } : {}),
    ...(rule.query ? { query: rule.query } : {}),
  }));
}

function fieldRule(rule: FieldRule): CompiledFieldRule {
  return {
    selector: rule.selector,
    ...(rule.attr !== undefined ? { attr: rule.attr } : {}),
    ...(rule.pattern !== undefined ? { pattern: toRegExp(rule.pattern) } : {}),
    strip: (rule.strip || []).map(toRegExp),
    all: rule.all === true,
  };
}

function controlRule(rule: ControlRule): CompiledControlRule {
  const { text, notText, ...rest } = rule;
  return {
    ...rest,
    ...(text !== undefined ? { text: toRegExp(text) } : {}),
    ...(notText !== undefined ? { notText: toRegExp(notText) } : {}),
  };
}

/** 검사를 통과한 어댑터를 컴파일한다(검사하지 않는다) */
export function buildAdapter(spec: SiteAdapter): CompiledAdapter {
  const pages: CompiledAdapter['pages'] = {};
  for (const [kind, rules] of Object.entries(spec.pages || {})) pages[kind as PageKind] = urlRules(rules);
  const fields: CompiledAdapter['fields'] = {};
  for (const [key, rules] of Object.entries(spec.fields || {}))
    fields[key as AdapterField] = (rules || []).map(fieldRule);
  return {
    spec,
    id: spec.id,
    urls: urlRules(spec.match?.urls),
    paths: (spec.match?.paths || []).map(toRegExp),
    titles: (spec.match?.titles || []).map(toRegExp),
    pages,
    fields,
    controls: (spec.download?.controls || []).map(controlRule),
    ...(spec.download?.idPath !== undefined ? { idPath: toRegExp(spec.download.idPath) } : {}),
  };
}

/** 주소가 규칙에 맞는가. host는 프록시를 푼 호스트(부르는 쪽이 준다). */
export function urlRuleMatches(rule: CompiledUrlRule, url: URL, host = url.hostname): boolean {
  if (rule.host && !rule.host.test(host)) return false;
  if (rule.path && !rule.path.test(url.pathname)) return false;
  if (rule.pathIs && !rule.pathIs.includes(url.pathname.toLowerCase())) return false;
  if (rule.query && !rule.query.every((name) => url.searchParams.has(name))) return false;
  return true;
}
