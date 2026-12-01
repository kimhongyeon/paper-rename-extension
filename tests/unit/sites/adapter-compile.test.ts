// 4.5(PLAN.md 10.3): 사이트 어댑터 로더. 데이터를 검사하고 정규식을 컴파일한다. 잘못된 어댑터는 쓰지 않는다.
import { describe, expect, it } from 'vitest';
import { urlRuleMatches } from '../../../src/core/sites/adapter-compile';
import { compileAdapter, MAX_PATTERN_LENGTH } from '../../../src/core/sites/adapter-validate';

const base = { id: 'example', kind: 'paper', domains: ['example.org'] };
const compiled = (raw: unknown) => {
  const result = compileAdapter(raw);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.adapter;
};
const errorsOf = (raw: unknown) => {
  const result = compileAdapter(raw);
  return result.ok ? [] : result.errors;
};

describe('compileAdapter', () => {
  it('최소 어댑터(id·kind·domains)', () => {
    const adapter = compiled(base);
    expect(adapter.id).toBe('example');
    expect(adapter.spec).toEqual(base);
    expect(adapter.urls).toEqual([]);
  });

  it('JSON으로 옮겨도 같은 어댑터다(함수·RegExp를 담지 않는다)', () => {
    const raw = {
      ...base,
      language: 'ko',
      legacySource: 'Example',
      match: {
        urls: [{ host: 'example', path: '/portal/' }],
        paths: [{ re: '/Detail/Ar$', flags: '' }],
        titles: ['Example'],
      },
      pages: { main: [{ pathIs: ['/', '/Index.do'] }], list: [{ path: '^/search/' }] },
      fields: {
        title: [{ selector: '#title', strip: ['\\s*-\\s*Example.*$'] }],
        author: [{ selector: '.author', all: true }],
      },
      labels: { 저자: 'author', 발행기관: 'publisher' },
      defaults: { publisher: '예시편찬원' },
      download: {
        controls: [
          { call: 'fn_getDownLode', args: { url: 0, filename: 1 } },
          { text: '다운로드', notText: '마이' },
        ],
        idParams: ['id'],
        relaxedText: true,
      },
      listRow: { row: '.gs_r', title: '.gs_rt', byline: '.gs_a' },
      modules: ['kci-citation'],
    };
    expect(compiled(JSON.parse(JSON.stringify(raw))).spec).toEqual(raw);
  });

  it('문자열 패턴은 대소문자를 가리지 않고, { re, flags: "" }는 가린다', () => {
    const adapter = compiled({ ...base, match: { titles: ['example'], paths: [{ re: '/Detail/Ar$', flags: '' }] } });
    expect(adapter.titles[0]?.test('EXAMPLE')).toBe(true);
    expect(adapter.paths[0]?.test('/Detail/Ar')).toBe(true);
    expect(adapter.paths[0]?.test('/detail/ar')).toBe(false);
  });

  it('모르는 칸·잘못된 값을 오류로 돌려준다', () => {
    expect(errorsOf({ ...base, script: 'alert(1)' })).toEqual(['(어댑터): 모르는 칸 script']);
    expect(errorsOf({ ...base, id: 'Bad Id' })).toEqual(['id: 소문자·숫자·하이픈']);
    expect(errorsOf({ ...base, kind: 'book' })).toHaveLength(1);
    expect(errorsOf({ ...base, domains: ['*.example.org'] })).toEqual(['domains[0]: 소문자 도메인']);
    expect(errorsOf({ ...base, fields: { titel: [{ selector: 'h1' }] } })).toEqual([
      'fields.titel: 모르는 서지 칸 titel',
    ]);
    expect(errorsOf({ ...base, fields: { title: [{ attr: 'content' }] } })).toEqual([
      'fields.title[0]: selector가 있어야 한다',
    ]);
    expect(errorsOf({ ...base, labels: { 저자: 'writer' } })).toEqual(['labels.저자: 모르는 서지 칸 writer']);
    expect(errorsOf({ ...base, modules: ['eval'] })).toEqual(['modules[0]: 모르는 모듈 eval']);
    expect(errorsOf({ ...base, pages: { home: [] } })).toEqual(['pages.home: 모르는 화면 종류']);
    expect(errorsOf({ ...base, match: { urls: [{}] } })).toEqual(['match.urls[0]: 조건이 하나도 없다']);
    expect(errorsOf({ ...base, download: { controls: [{ text: 'x', notText: '(' }] } })).toEqual([
      'download.controls[0].notText: 정규식이 아니다',
    ]);
    expect(errorsOf({ ...base, download: { controls: [{ call: 'a(); b' }] } })).toEqual([
      'download.controls[0].call: 함수 이름',
    ]);
  });

  it('정규식: 허용한 플래그·길이 안에서만, 문법이 틀리면 오류', () => {
    expect(errorsOf({ ...base, match: { titles: [{ re: 'x', flags: 'g' }] } })).toEqual([
      'match.titles[0]: 플래그는 i·u만',
    ]);
    expect(errorsOf({ ...base, match: { titles: ['a'.repeat(MAX_PATTERN_LENGTH + 1)] } })).toEqual([
      `match.titles[0]: 패턴이 ${MAX_PATTERN_LENGTH}자를 넘는다`,
    ]);
    expect(errorsOf({ ...base, match: { titles: ['(unclosed'] } })).toEqual(['match.titles[0]: 정규식이 아니다']);
  });
});

describe('urlRuleMatches', () => {
  const rules = compiled({
    ...base,
    match: { urls: [{ host: 'kci\\.go\\.kr', path: '/kciportal/' }] },
    pages: { main: [{ pathIs: ['/', '/Index.do'] }], detail: [{ path: '^/view', query: ['id'] }] },
  });
  it('적은 조건을 모두 맞춰야 한다', () => {
    const rule = rules.urls[0]!;
    expect(urlRuleMatches(rule, new URL('https://www.kci.go.kr/kciportal/ci/x.kci'))).toBe(true);
    expect(urlRuleMatches(rule, new URL('https://www.kci.go.kr/other'))).toBe(false);
    expect(urlRuleMatches(rule, new URL('https://proxy.ac.kr/kciportal/x'), 'www.kci.go.kr.proxy.ac.kr')).toBe(true);
  });
  it('pathIs는 소문자로, query는 이름이 있는지', () => {
    expect(urlRuleMatches(rules.pages.main![0]!, new URL('https://example.org/index.do'))).toBe(true);
    expect(urlRuleMatches(rules.pages.detail![0]!, new URL('https://example.org/view?id=1'))).toBe(true);
    expect(urlRuleMatches(rules.pages.detail![0]!, new URL('https://example.org/view'))).toBe(false);
  });
});
