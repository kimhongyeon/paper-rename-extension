import { expect, it } from 'vitest';
import { compileAdapter } from './adapter-validate';

const base = { id: 'sample', kind: 'paper', domains: ['example.org'] };
it('객체가 아닌 어댑터를 거부한다', () => {
  expect(compileAdapter(null)).toEqual({ ok: false, errors: ['어댑터는 객체여야 한다'] });
});

it.each<[object, string[]]>([
  [
    { domains: null, language: 'KOREAN', legacySource: 1, modules: false },
    ['domains', 'language', 'legacySource', 'modules'],
  ],
  [
    { match: [], pages: null, fields: [], labels: false, download: 1, listRow: null },
    ['match', 'pages', 'fields', 'labels', 'download', 'listRow'],
  ],
  [
    { match: { extra: 1, urls: false, paths: 1, titles: [null, '', { re: 'ok', extra: true }] } },
    ['match', 'match.urls', 'match.paths', 'match.titles[0]', 'match.titles[1]', 'match.titles[2]'],
  ],
  [
    { pages: { detail: [false, { extra: 1, pathIs: 2, query: false }] } },
    ['pages.detail[0]', 'pages.detail[1]', 'pages.detail[1].pathIs', 'pages.detail[1].query'],
  ],
  [
    {
      fields: { title: 1, author: [{ selector: 'a', attr: true, all: 1, extra: true }] },
      defaults: { year: 2024 },
      listRow: { row: 'tr', title: 'td', byline: 3 },
    },
    [
      'fields.title',
      'fields.author[0]',
      'fields.author[0].attr',
      'fields.author[0].all',
      'defaults.year',
      'listRow.byline',
    ],
  ],
  [
    { download: { extra: true, idPath: '[', relaxedText: 1, idParams: 1, controls: false } },
    ['download', 'download.idPath', 'download.relaxedText', 'download.idParams', 'download.controls'],
  ],
  [
    { download: { controls: [null, { extra: 1, selector: '', anyHost: 1, hosts: false, attrs: 'url' }] } },
    [
      'download.controls[0]',
      'download.controls[1]',
      'download.controls[1].selector',
      'download.controls[1].anyHost',
      'download.controls[1].hosts',
      'download.controls[1].attrs',
    ],
  ],
])('잘못된 설정의 위치를 모두 보고한다 %j', (raw, paths) => {
  const result = compileAdapter({ ...base, ...raw });
  if (result.ok) throw new Error('잘못된 어댑터를 허용함');
  expect(result.errors.map((e) => e.split(':')[0])).toEqual(expect.arrayContaining(paths));
});
