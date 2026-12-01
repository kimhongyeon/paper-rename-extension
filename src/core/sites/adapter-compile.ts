// 사이트 어댑터 로더 (PLAN.md 10.3, 4.5): 데이터(SiteAdapter)를 검사하고 정규식을 컴파일한다.
// zod를 쓰지 않는다(콘텐츠 스크립트에서 돈다). 모르는 칸·잘못된 값은 오류 목록으로 돌려주고 어댑터를 쓰지 않는다.
// 정규식 안전(PLAN.md 5.5에서 LLM이 만든 어댑터를 받기 전에 다시 볼 것): 플래그는 i·u만, 패턴은 200자까지.
// 길이 제한은 ReDoS를 막지 못한다. 사용자·LLM 어댑터를 받을 때는 패턴 검사(중첩 반복 거부 등)를 더해야 한다.
import { ADAPTER_MODULES, type AdapterField, type SiteAdapter, type UrlRule } from './adapter';

export const MAX_PATTERN_LENGTH = 200;
const ALLOWED_FLAGS = /^[iu]*$/;

const FIELDS: readonly AdapterField[] = [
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
  'genre',
  'department',
  'permitNumber',
  'siteName',
  'province',
  'district',
  'submittedDate',
];

const TOP_KEYS = [
  'id',
  'kind',
  'domains',
  'language',
  'legacySource',
  'match',
  'pages',
  'fields',
  'labels',
  'defaults',
  'download',
  'listRow',
  'modules',
];
const PAGE_KINDS = ['main', 'list', 'detail', 'viewer', 'ignore'] as const;
type PageKind = (typeof PAGE_KINDS)[number];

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

/** 컴파일한 어댑터. 원래 데이터(spec)와 정규식으로 바꾼 규칙을 함께 둔다. */
export interface CompiledAdapter {
  spec: SiteAdapter;
  id: string;
  urls: CompiledUrlRule[];
  paths: RegExp[];
  titles: RegExp[];
  pages: Partial<Record<PageKind, CompiledUrlRule[]>>;
  fields: Partial<Record<AdapterField, CompiledFieldRule[]>>;
}

export type CompileResult = { ok: true; adapter: CompiledAdapter } | { ok: false; errors: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

class Errors {
  list: string[] = [];
  add(path: string, message: string): void {
    this.list.push(`${path}: ${message}`);
  }
}

function compilePattern(spec: unknown, path: string, errors: Errors): RegExp | undefined {
  let source: unknown;
  let flags: unknown = 'i';
  if (typeof spec === 'string') {
    source = spec;
  } else if (isObject(spec)) {
    source = spec.re;
    flags = spec.flags ?? '';
    const extra = Object.keys(spec).filter((key) => key !== 're' && key !== 'flags');
    if (extra.length) errors.add(path, `모르는 칸 ${extra.join(', ')}`);
  } else {
    errors.add(path, '패턴은 문자열 또는 { re, flags }');
    return undefined;
  }
  if (typeof source !== 'string' || !source) {
    errors.add(path, '빈 패턴');
    return undefined;
  }
  if (source.length > MAX_PATTERN_LENGTH) {
    errors.add(path, `패턴이 ${MAX_PATTERN_LENGTH}자를 넘는다`);
    return undefined;
  }
  if (typeof flags !== 'string' || !ALLOWED_FLAGS.test(flags)) {
    errors.add(path, '플래그는 i·u만');
    return undefined;
  }
  try {
    return new RegExp(source, flags);
  } catch (_error) {
    errors.add(path, '정규식이 아니다');
    return undefined;
  }
}

function compilePatterns(value: unknown, path: string, errors: Errors): RegExp[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.add(path, '패턴 목록이어야 한다');
    return [];
  }
  return value
    .map((spec, index) => compilePattern(spec, `${path}[${index}]`, errors))
    .filter((re): re is RegExp => Boolean(re));
}

function compileUrlRules(value: unknown, path: string, errors: Errors): CompiledUrlRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.add(path, '주소 규칙 목록이어야 한다');
    return [];
  }
  return value.map((rule: unknown, index) => {
    const at = `${path}[${index}]`;
    const out: CompiledUrlRule = {};
    if (!isObject(rule)) {
      errors.add(at, '주소 규칙은 객체');
      return out;
    }
    const extra = Object.keys(rule).filter((key) => !['host', 'path', 'pathIs', 'query'].includes(key));
    if (extra.length) errors.add(at, `모르는 칸 ${extra.join(', ')}`);
    const r = rule as UrlRule;
    if (r.host !== undefined) out.host = compilePattern(r.host, `${at}.host`, errors);
    if (r.path !== undefined) out.path = compilePattern(r.path, `${at}.path`, errors);
    if (r.pathIs !== undefined) {
      if (isStringArray(r.pathIs)) out.pathIs = r.pathIs.map((p) => p.toLowerCase());
      else errors.add(`${at}.pathIs`, '문자열 목록');
    }
    if (r.query !== undefined) {
      if (isStringArray(r.query)) out.query = r.query;
      else errors.add(`${at}.query`, '문자열 목록');
    }
    if (!out.host && !out.path && !out.pathIs && !out.query) errors.add(at, '조건이 하나도 없다');
    return out;
  });
}

function checkFieldKey(key: string, path: string, errors: Errors): key is AdapterField {
  if ((FIELDS as readonly string[]).includes(key)) return true;
  errors.add(path, `모르는 서지 칸 ${key}`);
  return false;
}

function compileFields(value: unknown, errors: Errors): CompiledAdapter['fields'] {
  const out: CompiledAdapter['fields'] = {};
  if (value === undefined) return out;
  if (!isObject(value)) {
    errors.add('fields', '객체여야 한다');
    return out;
  }
  for (const [key, rules] of Object.entries(value)) {
    if (!checkFieldKey(key, `fields.${key}`, errors)) continue;
    if (!Array.isArray(rules)) {
      errors.add(`fields.${key}`, '규칙 목록이어야 한다');
      continue;
    }
    out[key] = rules.map((rule: unknown, index) => {
      const at = `fields.${key}[${index}]`;
      if (!isObject(rule) || typeof rule.selector !== 'string' || !rule.selector) {
        errors.add(at, 'selector가 있어야 한다');
        return { selector: '', strip: [], all: false };
      }
      const extra = Object.keys(rule).filter((k) => !['selector', 'attr', 'pattern', 'strip', 'all'].includes(k));
      if (extra.length) errors.add(at, `모르는 칸 ${extra.join(', ')}`);
      if (rule.attr !== undefined && typeof rule.attr !== 'string') errors.add(`${at}.attr`, '문자열');
      if (rule.all !== undefined && typeof rule.all !== 'boolean') errors.add(`${at}.all`, '참/거짓');
      return {
        selector: rule.selector,
        ...(typeof rule.attr === 'string' ? { attr: rule.attr } : {}),
        ...(rule.pattern !== undefined ? { pattern: compilePattern(rule.pattern, `${at}.pattern`, errors) } : {}),
        strip: compilePatterns(rule.strip, `${at}.strip`, errors),
        all: rule.all === true,
      };
    });
  }
  return out;
}

function checkStringMap(value: unknown, path: string, errors: Errors, valuesAreFields: boolean): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.add(path, '객체여야 한다');
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') errors.add(`${path}.${key}`, '문자열');
    else if (valuesAreFields) checkFieldKey(item, `${path}.${key}`, errors);
    else checkFieldKey(key, `${path}.${key}`, errors);
  }
}

function checkDownload(value: unknown, errors: Errors): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.add('download', '객체여야 한다');
    return;
  }
  const extra = Object.keys(value).filter((key) => !['controls', 'idParams', 'relaxedText'].includes(key));
  if (extra.length) errors.add('download', `모르는 칸 ${extra.join(', ')}`);
  if (value.idParams !== undefined && !isStringArray(value.idParams)) errors.add('download.idParams', '문자열 목록');
  if (value.relaxedText !== undefined && typeof value.relaxedText !== 'boolean')
    errors.add('download.relaxedText', '참/거짓');
  if (value.controls === undefined) return;
  if (!Array.isArray(value.controls)) {
    errors.add('download.controls', '목록이어야 한다');
    return;
  }
  value.controls.forEach((control: unknown, index) => {
    const at = `download.controls[${index}]`;
    if (!isObject(control)) {
      errors.add(at, '객체여야 한다');
      return;
    }
    const keys = Object.keys(control);
    const unknown = keys.filter((key) => !['selector', 'call', 'args', 'text', 'notText'].includes(key));
    if (unknown.length) errors.add(at, `모르는 칸 ${unknown.join(', ')}`);
    if (!control.selector && !control.call && control.text === undefined) errors.add(at, '조건이 하나도 없다');
    if (control.text !== undefined) compilePattern(control.text, `${at}.text`, errors);
    if (control.notText !== undefined) compilePattern(control.notText, `${at}.notText`, errors);
    if (control.call !== undefined && (typeof control.call !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(control.call)))
      errors.add(`${at}.call`, '함수 이름');
  });
}

/** 어댑터 데이터 하나를 검사하고 컴파일한다. 오류가 하나라도 있으면 쓰지 않는다. */
export function compileAdapter(raw: unknown): CompileResult {
  const errors = new Errors();
  if (!isObject(raw)) return { ok: false, errors: ['어댑터는 객체여야 한다'] };
  const extra = Object.keys(raw).filter((key) => !TOP_KEYS.includes(key));
  if (extra.length) errors.add('(어댑터)', `모르는 칸 ${extra.join(', ')}`);
  if (typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(raw.id)) errors.add('id', '소문자·숫자·하이픈');
  if (raw.kind !== 'paper' && raw.kind !== 'report') errors.add('kind', "'paper' 또는 'report'");
  if (!isStringArray(raw.domains)) errors.add('domains', '문자열 목록');
  else
    raw.domains.forEach((domain, index) => {
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) errors.add(`domains[${index}]`, '소문자 도메인');
    });
  if (
    raw.language !== undefined &&
    (typeof raw.language !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(raw.language))
  )
    errors.add('language', 'BCP 47 언어 태그');
  if (raw.legacySource !== undefined && typeof raw.legacySource !== 'string') errors.add('legacySource', '문자열');

  const match = raw.match;
  let urls: CompiledUrlRule[] = [];
  let paths: RegExp[] = [];
  let titles: RegExp[] = [];
  if (match !== undefined) {
    if (!isObject(match)) errors.add('match', '객체여야 한다');
    else {
      const unknown = Object.keys(match).filter((key) => !['urls', 'paths', 'titles'].includes(key));
      if (unknown.length) errors.add('match', `모르는 칸 ${unknown.join(', ')}`);
      urls = compileUrlRules(match.urls, 'match.urls', errors);
      paths = compilePatterns(match.paths, 'match.paths', errors);
      titles = compilePatterns(match.titles, 'match.titles', errors);
    }
  }

  const pages: CompiledAdapter['pages'] = {};
  if (raw.pages !== undefined) {
    if (!isObject(raw.pages)) errors.add('pages', '객체여야 한다');
    else
      for (const [key, rules] of Object.entries(raw.pages)) {
        if (!(PAGE_KINDS as readonly string[]).includes(key)) {
          errors.add(`pages.${key}`, '모르는 화면 종류');
          continue;
        }
        pages[key as PageKind] = compileUrlRules(rules, `pages.${key}`, errors);
      }
  }

  const fields = compileFields(raw.fields, errors);
  checkStringMap(raw.labels, 'labels', errors, true);
  checkStringMap(raw.defaults, 'defaults', errors, false);
  checkDownload(raw.download, errors);
  if (raw.listRow !== undefined) {
    const row = raw.listRow;
    if (!isObject(row) || typeof row.row !== 'string' || typeof row.title !== 'string')
      errors.add('listRow', 'row·title 선택자가 있어야 한다');
    else if (row.byline !== undefined && typeof row.byline !== 'string') errors.add('listRow.byline', '문자열');
  }
  if (raw.modules !== undefined) {
    if (!isStringArray(raw.modules)) errors.add('modules', '문자열 목록');
    else
      raw.modules.forEach((name, index) => {
        if (!(ADAPTER_MODULES as readonly string[]).includes(name))
          errors.add(`modules[${index}]`, `모르는 모듈 ${name}`);
      });
  }

  if (errors.list.length) return { ok: false, errors: errors.list };
  const spec = raw as unknown as SiteAdapter;
  return { ok: true, adapter: { spec, id: spec.id, urls, paths, titles, pages, fields } };
}

/** 주소가 규칙에 맞는가. host는 프록시를 푼 호스트(부르는 쪽이 준다). */
export function urlRuleMatches(rule: CompiledUrlRule, url: URL, host = url.hostname): boolean {
  if (rule.host && !rule.host.test(host)) return false;
  if (rule.path && !rule.path.test(url.pathname)) return false;
  if (rule.pathIs && !rule.pathIs.includes(url.pathname.toLowerCase())) return false;
  if (rule.query && !rule.query.every((name) => url.searchParams.has(name))) return false;
  return true;
}
