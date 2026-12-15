// 4.7(PLAN.md 10.3): 사이트 어댑터의 다운로드 컨트롤 규칙 엔진. 내장 어댑터와 별개로 규칙의 뜻을 본다.
import { describe, expect, it } from 'vitest';
import type { SiteAdapter } from './adapter';
import { compileAdapter } from './adapter-validate';
import {
  controlSearchText,
  getControlSource,
  siteControlForHost,
  decodeHtmlEntities,
  parseJsCallArgs,
  controlFromAdapters,
  reportAdapterForHost,
  reportLabelMap,
} from './report-controls';

function compiled(raw: SiteAdapter) {
  const result = compileAdapter(raw);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.adapter;
}

const archive = compiled({
  id: 'archive',
  kind: 'report',
  domains: ['archive.go.kr'],
  legacySource: 'archive',
  download: {
    controls: [
      {
        call: 'fn_get',
        attrs: { url: 'data-url', filename: 'data-filename', sequence: 'data-info' },
        args: { url: 0 },
        filenameFrom: ['url'],
        anyHost: true,
      },
    ],
  },
});
const portal = compiled({
  id: 'portal',
  kind: 'report',
  domains: ['portal.or.kr'],
  defaults: { publisher: '포털연구원' },
  download: {
    relaxedText: true,
    controls: [
      { call: 'fnOri', args: { url: 0, fileIdx: 1, menuIdx: 2 }, filenameFrom: ['title', 'row'], anyHost: true },
      {
        selector: 'a, button',
        text: '다운로드',
        notText: '마이',
        kind: 'portal-text',
        hosts: ['digital.portal.or.kr'],
      },
    ],
  },
});
const paper = compiled({
  id: 'paper-site',
  kind: 'paper',
  domains: ['paper.kr'],
  download: { controls: [{ call: 'fn_get', anyHost: true, kind: 'paper' }] },
});
const ADAPTERS = [paper, archive, portal];

function control(html: string): Element {
  return new DOMParser().parseFromString(html, 'text/html').getElementById('c') as Element;
}

describe('controlFromAdapters', () => {
  it('속성이 call보다 먼저, 파일 이름이 없으면 주소에서. 종류는 legacySource', () => {
    expect(
      controlFromAdapters(
        control(`<a id="c" href="javascript:fn_get('/files/b.pdf')" data-info="2" data-url="/files/a.pdf">받기</a>`),
        '',
        ADAPTERS,
      ),
    ).toEqual({
      sourceKind: 'archive',
      downloadUrl: '/files/a.pdf',
      originalFilename: 'a.pdf',
      fileTitle: 'a.pdf',
      sequenceNumber: '2',
    });
  });

  it('anyHost 규칙은 어느 호스트에서나, 보고서 어댑터만(논문 어댑터의 규칙은 보지 않는다)', () => {
    const fn = control(`<a id="c" href="javascript:fn_get('/x/보고서.pdf')">받기</a>`);
    for (const host of ['archive.go.kr', 'portal.or.kr', 'example.com', ''])
      expect(controlFromAdapters(fn, host, ADAPTERS)?.sourceKind).toBe('archive');
  });

  it('인수 위치·title의 [이름.pdf]·li 글자의 PDF 이름, 사이트 고정값은 기관으로', () => {
    expect(
      controlFromAdapters(
        control(`<ul><li>부여 보고서.pdf (3MB) <a id="c" onclick="fnOri('/down.do', '7', '9')">다운로드</a></li></ul>`),
        'example.com',
        ADAPTERS,
      ),
    ).toEqual({
      sourceKind: 'portal',
      downloadUrl: '/down.do',
      fileIdx: '7',
      menuIdx: '9',
      originalFilename: '부여 보고서.pdf',
      fileTitle: '부여 보고서.pdf',
      sequenceNumber: '',
      agency: '포털연구원',
    });
    expect(
      controlFromAdapters(
        control(`<a id="c" title="[익산  보고서.pdf] 새창" onclick="fnOri('/down.do')">다운로드</a>`),
        '',
        ADAPTERS,
      )?.fileTitle,
    ).toBe('익산 보고서.pdf');
  });

  it('사이트 규칙은 그 사이트(와 hosts)에서만, 선택자·글자·제외 글자를 모두 본다', () => {
    const text = control('<a id="c" href="#">선택 자료 다운로드</a>');
    expect(controlFromAdapters(text, 'digital.portal.or.kr', ADAPTERS)).toEqual({
      sourceKind: 'portal-text',
      downloadUrl: '',
      originalFilename: '',
      fileTitle: '',
      sequenceNumber: '',
      agency: '포털연구원',
    });
    expect(controlFromAdapters(text, 'www.portal.or.kr', ADAPTERS)).toBeNull();
    expect(controlFromAdapters(text, 'archive.go.kr', ADAPTERS)).toBeNull();
    expect(controlFromAdapters(control('<span id="c">다운로드</span>'), 'digital.portal.or.kr', ADAPTERS)).toBeNull();
    expect(controlFromAdapters(control('<a id="c">마이 다운로드</a>'), 'digital.portal.or.kr', ADAPTERS)).toBeNull();
  });

  it('보고서 어댑터는 등록 도메인으로 찾는다', () => {
    expect(reportAdapterForHost('www.archive.go.kr', ADAPTERS)?.id).toBe('archive');
    expect(reportAdapterForHost('paper.kr', ADAPTERS)).toBeUndefined();
    expect(reportAdapterForHost('', ADAPTERS)).toBeUndefined();
  });
});

describe('reportLabelMap', () => {
  it('사이트 labels를 보고서 표 사실 이름으로(띄어쓰기를 지운다, 보고서에 없는 칸은 버린다)', () => {
    const site = compiled({
      id: 'site',
      kind: 'report',
      domains: ['site.go.kr'],
      labels: { '조사 기관명': 'publisher', 보고서제목: 'title', 저자: 'author', 허가: 'permitNumber' },
    });
    expect(reportLabelMap('www.site.go.kr', [site])).toEqual({
      조사기관명: 'agency',
      보고서제목: 'reportTitle',
      허가: 'permitNumber',
    });
    expect(reportLabelMap('other.go.kr', [site])).toEqual({});
  });
});
it('함수 인수 안의 따옴표와 중첩 호출의 쉼표를 보존한다', () => {
  expect(parseJsCallArgs(null, 'get')).toEqual([]);
  expect(parseJsCallArgs(String.raw`get('a\'b',pair(1,2))`, 'get')).toEqual(["a'b", 'pair(1,2)']);
  expect(decodeHtmlEntities('&#0;&#x0;')).toBe('&#0;&#x0;');
  expect(decodeHtmlEntities('&#1114112;&#x110000;')).toBe('&#1114112;&#x110000;');
  expect(decodeHtmlEntities('&#1114111;&#x10ffff;')).toBe('\u{10ffff}\u{10ffff}');
});
it('빠진 컨트롤, 이미지 검색이 없는 노드와 오류가 있는 선택자를 처리한다', () => {
  expect(getControlSource(null)).toBe('');
  expect(controlSearchText(undefined)).toBe('');
  expect(controlSearchText({ textContent: 'PDF' } as Element)).toBe('PDF');
  expect(siteControlForHost(null, 'portal.or.kr')).toBeNull();
  expect(controlFromAdapters(null, 'portal.or.kr')).toBeNull();
  const broken = compiled({
    id: 'broken',
    kind: 'report',
    domains: ['broken.org'],
    download: { relaxedText: true, controls: [{ selector: '[' }] },
  });
  expect(siteControlForHost(control('<a id="c">PDF</a>'), 'broken.org', [broken])).toBeNull();
  expect(controlFromAdapters(control('<a id="c" onclick="fn_get()">PDF</a>'), 'archive.go.kr', ADAPTERS)).toMatchObject(
    { originalFilename: '' },
  );
});
