// 5.5: 학습한 어댑터는 fields·labels만 받고, 다른 페이지에도 맞을 선택자만 받는다.
import { describe, expect, it } from 'vitest';
import {
  checkLearnedAdapter,
  isStableSelector,
  parseUserAdapterMap,
  putUserAdapter,
  toSiteAdapter,
  userAdapterHostOf,
  USER_ADAPTERS_MAX,
} from './user-adapter';
import { compileAdapter } from './adapter-validate';

it('페이지 주소가 없으면 추출 규칙의 호스트를 만들지 않는다', () => {
  expect(userAdapterHostOf(null)).toBe('');
  expect(userAdapterHostOf(undefined)).toBe('');
});

describe('isStableSelector', () => {
  it.each(['h1.article-title', 'div.meta span.author', 'meta[name="dc.title"]', '#paper-title', 'td.value > a'])(
    '받는다: %s',
    (selector) => expect(isStableSelector(selector)).toBe(true),
  );
  it.each([
    '#art-48213',
    'li:nth-child(3)',
    'h1, h2',
    'span:contains(저자)',
    'a[href="https://example.com/very/long/path/to/this/paper"]',
    '',
    'x'.repeat(201),
  ])('거부한다: %s', (selector) => expect(isStableSelector(selector)).toBe(false));
});

describe('checkLearnedAdapter', () => {
  it('fields·labels만 받아 정리한다', () => {
    const result = checkLearnedAdapter({
      fields: { title: [{ selector: ' h1.title ' }], author: [{ selector: 'span.author', all: true }] },
      labels: { '발행기관 :': 'publisher' },
    });
    expect(result).toEqual({
      ok: true,
      adapter: {
        fields: { title: [{ selector: 'h1.title' }], author: [{ selector: 'span.author', all: true }] },
        labels: { 발행기관: 'publisher' },
      },
    });
  });

  it('다른 칸(match·download·modules)은 받지 않는다: anyHost로 보고서 컨트롤을 가로챌 수 없다', () => {
    for (const key of ['match', 'download', 'modules', 'pages', 'defaults', 'id', 'domains']) {
      const result = checkLearnedAdapter({ fields: { title: [{ selector: 'h1' }] }, [key]: {} });
      expect(result.ok, key).toBe(false);
    }
  });

  it('정규식(pattern·strip)은 받지 않는다(ReDoS)', () => {
    expect(checkLearnedAdapter({ fields: { title: [{ selector: 'h1', pattern: '(a+)+$' }] } }).ok).toBe(false);
    expect(checkLearnedAdapter({ fields: { title: [{ selector: 'h1', strip: ['x'] }] } }).ok).toBe(false);
  });

  it('학습할 수 없는 칸·속성·라벨 값, 빈 어댑터는 거부한다', () => {
    expect(checkLearnedAdapter({ fields: { siteName: [{ selector: 'h1' }] } }).ok).toBe(false);
    expect(checkLearnedAdapter({ fields: { title: [{ selector: 'h1', attr: 'onclick' }] } }).ok).toBe(false);
    expect(checkLearnedAdapter({ labels: { 저자: 'evil' } }).ok).toBe(false);
    expect(checkLearnedAdapter({}).ok).toBe(false);
    expect(checkLearnedAdapter({ fields: { title: [] } }).ok).toBe(false);
    expect(checkLearnedAdapter('x').ok).toBe(false);
  });

  it('통과한 것은 공용 검사(compileAdapter)도 통과한다', () => {
    const result = checkLearnedAdapter({
      fields: {
        title: [{ selector: 'h1.title', attr: 'title' }],
        author: [{ selector: 'span.author', all: true }],
        DOI: [{ selector: 'meta[name="dc.identifier"]', attr: 'content' }],
      },
      labels: { 발행기관: 'publisher', 연도: 'year' },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(compileAdapter(toSiteAdapter('journal.example.org', result.adapter)).ok).toBe(true);
  });

  it('SiteAdapter로 바꾸면 id·종류·도메인은 확장이 정한다', () => {
    expect(toSiteAdapter('journal.example.ac.kr', { fields: { title: [{ selector: 'h1' }] } })).toEqual({
      id: 'user-journal-example-ac-kr',
      kind: 'paper',
      domains: ['journal.example.ac.kr'],
      fields: { title: [{ selector: 'h1' }] },
    });
  });
});

describe('저장 묶음', () => {
  it('호스트를 열쇠로, 맞지 않는 항목은 버린다', () => {
    const map = parseUserAdapterMap({
      'journal.example.org': { fields: { title: [{ selector: 'h1' }] }, at: 1 },
      'bad.example.org': { fields: { title: [{ selector: '#id-12345' }] }, at: 1 },
      '127.0.0.1': { fields: { title: [{ selector: 'h1' }] }, at: 1 },
      'no-time.example.org': { fields: { title: [{ selector: 'h1' }] } },
    });
    expect(Object.keys(map)).toEqual(['journal.example.org']);
  });

  it('상한을 넘으면 오래된 것부터 지우고, null이면 지운다', () => {
    let map = parseUserAdapterMap({});
    for (let i = 0; i <= USER_ADAPTERS_MAX; i += 1)
      map = putUserAdapter(map, `s${i}.example.org`, { fields: { title: [{ selector: 'h1' }] } }, i);
    expect(Object.keys(map)).toHaveLength(USER_ADAPTERS_MAX);
    expect(map['s0.example.org']).toBeUndefined();
    map = putUserAdapter(map, 's1.example.org', null, 999);
    expect(map['s1.example.org']).toBeUndefined();
  });

  it('주소의 호스트', () => {
    expect(userAdapterHostOf('https://Journal.Example.org/a?b=1')).toBe('journal.example.org');
    expect(userAdapterHostOf('http://localhost:3000/')).toBe('');
    expect(userAdapterHostOf('file:///x')).toBe('');
    expect(userAdapterHostOf('nope')).toBe('');
  });
});

it('속성값은 40자까지 허용한다', () => {
  expect(isStableSelector(null)).toBe(false);
  expect(isStableSelector('[name="' + 'a'.repeat(40) + '"]')).toBe(true);
  expect(isStableSelector('[name="' + 'a'.repeat(41) + '"]')).toBe(false);
});
it.each([
  { fields: [] },
  { fields: { title: [null] } },
  { fields: { author: [{ selector: '.a', all: 1 }] } },
  { labels: [] },
  { labels: { ' ': 'author' } },
  { labels: Object.fromEntries(Array.from({ length: 31 }, (_, i) => ['label' + i, 'title'])) },
])('잘못된 학습 데이터는 거절한다 %j', (raw) => {
  expect(checkLearnedAdapter(raw).ok).toBe(false);
});
it('선택자 없이 라벨만 학습한 항목도 복원한다', () => {
  const entry = { at: 123, labels: { 제목: 'title' } };
  expect(parseUserAdapterMap({ 'example.org': entry })).toEqual({ 'example.org': { ...entry, host: 'example.org' } });
});
