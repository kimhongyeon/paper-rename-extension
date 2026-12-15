// 4.5(PLAN.md 10.3): 사이트 어댑터 로더. 데이터를 검사하고 정규식을 컴파일한다. 잘못된 어댑터는 쓰지 않는다.
import { describe, expect, it } from 'vitest';
import { buildAdapter, urlRuleMatches } from './adapter-compile';
import { compileAdapter, MAX_PATTERN_LENGTH } from './adapter-validate';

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
    expect(errorsOf({ ...base, download: { relaxedText: true, controls: [{ text: 'x', notText: '(' }] } })).toEqual([
      'download.controls[0].notText: 정규식이 아니다',
    ]);
    expect(errorsOf({ ...base, download: { controls: [{ call: 'a(); b' }] } })).toEqual([
      'download.controls[0].call: 함수 이름',
    ]);
  });

  it('다운로드 컨트롤 규칙(4.7): 속성·인수·파일 이름 찾을 곳·종류·호스트', () => {
    const report = { id: 'archive', kind: 'report', domains: ['archive.go.kr'] };
    const ok = compiled({
      ...report,
      download: {
        relaxedText: true,
        controls: [
          {
            call: 'fn_get',
            attrs: { url: 'data-url', filename: 'data-filename', sequence: 'data-info' },
            args: { url: 0, fileIdx: 1, menuIdx: 2 },
            filenameFrom: ['url', 'title', 'row'],
            kind: 'archive-file',
            anyHost: true,
          },
          { selector: 'a, button', text: '다운로드', notText: '마이', hosts: ['digital.archive.go.kr'] },
        ],
      },
    });
    expect(ok.controls[0]?.args).toEqual({ url: 0, fileIdx: 1, menuIdx: 2 });
    expect(ok.controls[1]?.text?.test('파일 다운로드')).toBe(true);
    expect(ok.controls[1]?.notText?.test('마이 Box')).toBe(true);

    const control = (rule: object, relaxedText = false) =>
      errorsOf({ ...report, download: { relaxedText, controls: [rule] } });
    // "다운로드" 글자는 어느 사이트에나 있다: 글자·선택자만 보는 규칙은 relaxedText가 있어야 한다.
    expect(control({ selector: 'a', text: '다운로드' })).toEqual([
      'download.controls[0]: 글자·선택자만 보는 규칙은 download.relaxedText가 참이어야 한다',
    ]);
    expect(control({ call: 'f', args: { path: 0 } })).toEqual(['download.controls[0].args.path: 모르는 칸']);
    expect(control({ call: 'f', args: { url: -1 } })).toEqual(['download.controls[0].args.url: 0~19 위치']);
    expect(control({ attrs: { url: 'data url' } })).toEqual(['download.controls[0].attrs.url: 속성 이름']);
    expect(control({ attrs: { url: 'data-url' }, args: { url: 0 } })).toEqual([
      'download.controls[0].args: call이 있어야 한다',
    ]);
    expect(control({ attrs: { sequence: 'data-info' } })).toEqual([
      'download.controls[0].attrs: call이 없으면 url·filename 속성이 있어야 한다(sequence만으로는 맞지 않는다)',
    ]);
    expect(control({ call: 'f', filenameFrom: ['page'] })).toEqual([
      "download.controls[0].filenameFrom: 'url'·'title'·'row' 목록",
    ]);
    expect(control({ call: 'f', kind: 'Bad Kind' })).toEqual(['download.controls[0].kind: 소문자·숫자·하이픈']);
    expect(control({ call: 'f', hosts: ['other.go.kr'] })).toEqual([
      'download.controls[0].hosts[0]: 어댑터 도메인의 호스트여야 한다',
    ]);
    expect(control({ call: 'f', anyHost: true, hosts: ['archive.go.kr'] })).toEqual([
      'download.controls[0].hosts: anyHost와 함께 쓸 수 없다',
    ]);
    expect(control({})).toEqual([
      'download.controls[0]: 조건이 하나도 없다',
      'download.controls[0]: 글자·선택자만 보는 규칙은 download.relaxedText가 참이어야 한다',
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

describe('download.idPath (4.14: 경로의 논문 번호)', () => {
  it('정규식으로 컴파일하고, 문자열이면 i 플래그, { re }이면 대소문자를 가린다', () => {
    expect(compiled({ ...base, download: { idPath: '/p/(\\d+)' } }).idPath).toEqual(/\/p\/(\d+)/i);
    expect(compiled({ ...base, download: { idPath: { re: '/p/(\\d+)' } } }).idPath?.flags).toBe('');
    expect(compiled(base).idPath).toBeUndefined();
  });

  it('번호를 담는 묶음이 없거나 정규식이 아니면 쓰지 않는다', () => {
    expect(errorsOf({ ...base, download: { idPath: '/p/\\d+' } })).toEqual([
      'download.idPath: 번호를 담는 묶음이 없다',
    ]);
    expect(errorsOf({ ...base, download: { idPath: '/p/(?:x)' } })).toEqual([
      'download.idPath: 번호를 담는 묶음이 없다',
    ]);
    expect(errorsOf({ ...base, download: { idPath: '(' } })).toEqual(['download.idPath: 정규식이 아니다']);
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

it('선택 필드가 비어 있으면 빈 규칙 목록으로 컴파일한다', () => {
  expect(buildAdapter({ ...base, kind: 'paper', fields: { title: undefined } }).fields.title).toEqual([]);
});
