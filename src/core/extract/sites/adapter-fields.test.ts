// 4.6(PLAN.md 10.3): 사이트 어댑터의 선언형 필드 규칙(fields)을 읽어 site-adapter 출처로 낸다.
import { describe, expect, it } from 'vitest';
import { extractPaper } from '../paper';
import { readAdapterFields, readAdapterValue, valueForLabel } from './adapter-fields';
import { genericTextRules } from '../text-rules';
import type { SiteAdapter } from '../../sites/adapter';
import { koTextRules } from '../../locale/ko/rules';

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const adapter: SiteAdapter = {
  id: 'example',
  kind: 'paper',
  domains: ['example.org'],
  fields: {
    title: [{ selector: '#missing' }, { selector: 'h1.paper', strip: ['\\s*\\|\\s*Example$'] }],
    author: [{ selector: '.authors li', all: true }],
    containerTitle: [{ selector: 'meta[name=journal]', attr: 'content' }],
    year: [{ selector: '.info', pattern: 'Published\\s+((?:19|20)\\d{2})' }],
    page: [{ selector: '.pages' }],
    DOI: [{ selector: 'a.doi', attr: 'href' }],
  },
};
const page = doc(`<html><head><meta name="journal" content="Journal of Tests (JT)"></head><body>
  <h1 class="paper">Energy = Mass: A Study | Example</h1>
  <ul class="authors"><li>Smith, John</li><li>Doe, Jane</li></ul>
  <p class="info">Received 2019. Published 2021 online.</p><span class="pages">pp. 10-20</span>
  <a class="doi" href="https://doi.org/10.1234/ABC">doi</a></body></html>`);

describe('readAdapterFields', () => {
  it('칸마다 앞의 규칙부터, attr·pattern·strip·all', () => {
    expect(readAdapterFields(page, adapter, genericTextRules)).toEqual({
      titleMain: 'Energy = Mass',
      titleSub: 'A Study',
      authors: ['John Smith', 'Jane Doe'],
      journalName: 'Journal of Tests (JT)',
      year: '2021',
      pageFirst: '10',
      pageLast: '20',
      doi: '10.1234/ABC',
    });
  });
  it('글자 규칙은 페이지 언어의 규칙(한국어면 대등제목·괄호를 뗀다)', () => {
    const fields = readAdapterFields(page, adapter, koTextRules);
    expect(fields.titleMain).toBe('Energy');
    expect(fields.journalName?.trim()).toBe('Journal of Tests');
  });
  it('fields가 없으면 빈 객체, 잘못된 선택자는 값이 없는 것', () => {
    expect(readAdapterFields(page, { ...adapter, fields: undefined }, genericTextRules)).toEqual({});
    expect(
      readAdapterFields(page, { ...adapter, fields: { title: [{ selector: '[[bad' }] } }, genericTextRules),
    ).toEqual({});
  });
  it('파이프라인에서 site-adapter 출처(citation_*보다 높다)로 들어간다', () => {
    const withMeta = doc(
      `<html lang="en"><meta name="citation_title" content="Meta Title"><body><h1 class="paper">Screen Title</h1></body></html>`,
    );
    const result = extractPaper({ document: withMeta, url: new URL('https://example.org/a'), adapter }, 'unknown');
    expect(result.item.title).toBe('Screen Title');
    expect(result.sourced.title?.source).toBe('site-adapter');
  });
});

describe('사이트별 필드와 표 라벨', () => {
  it('호가 숫자만 있으면 그대로 쓰고 저작권 안내는 저자로 쓰지 않는다', () => {
    const document = doc(
      '<h1>Pottery Study</h1><span class="issue">3</span><span class="author">Copyright all rights reserved</span>',
    );
    const fields: SiteAdapter['fields'] = {
      title: [{ selector: 'h1' }],
      issue: [{ selector: '.issue' }],
      author: [{ selector: '.author' }],
    };
    expect(readAdapterFields(document, { ...adapter, fields }, genericTextRules)).toEqual({
      titleMain: 'Pottery Study',
      titleSub: '',
      issue: '3',
    });
  });

  it('정규식의 전체 일치와 캡처가 없는 결과를 처리한다', () => {
    const rule: SiteAdapter = {
      ...adapter,
      fields: { title: [{ selector: 'h1', pattern: '유적 조사 연구' }], year: [{ selector: 'h1', pattern: '없는값' }] },
    };
    const document = doc('<h1>유적 조사 연구</h1>');
    expect(readAdapterValue(document, rule, 'title')).toBe('유적 조사 연구');
    expect(readAdapterValue(document, rule, 'year')).toBe('');
  });

  it('선언된 값이 없으면 스크립트와 스타일을 건너뛰어 라벨 값을 읽는다', () => {
    const document = doc('<dl><dt>학과</dt><script></script><style></style><dd>고고학과</dd><dt>빈항목</dt></dl>');
    const rule: SiteAdapter = { ...adapter, fields: {}, labels: { 학과: 'department', 빈항목: 'genre' } };
    expect(valueForLabel(document, '학과')).toBe('고고학과');
    expect(valueForLabel(document, '빈항목')).toBe('');
    expect(readAdapterFields(document, rule, koTextRules, true)).toEqual({ thesisDept: '고고학과' });
    expect(readAdapterFields(document, rule, koTextRules, false)).toEqual({});
  });

  it('권호와 학위 서지의 개별 칸을 보존한다', () => {
    const document = doc(
      '<h1>백제 고고학 연구</h1><b class="sub">부제목</b><i class="vol">제12권 제3호</i><i class="issue">제4호</i><span class="dept">고고학과</span><span class="degree">박사학위논문</span>',
    );
    const fields: SiteAdapter['fields'] = {
      title: [{ selector: 'h1' }],
      subtitle: [{ selector: '.sub' }],
      volume: [{ selector: '.vol' }],
      issue: [{ selector: '.issue' }],
      department: [{ selector: '.dept' }],
      genre: [{ selector: '.degree' }],
    };
    expect(readAdapterFields(document, { ...adapter, fields }, koTextRules)).toMatchObject({
      titleMain: '백제 고고학 연구',
      titleSub: '부제목',
      volume: '12',
      issue: '4',
      thesisDept: '고고학과',
      thesisDegree: '박사학위논문',
    });
    delete fields.issue;
    expect(readAdapterFields(document, { ...adapter, fields }, koTextRules)).toMatchObject({
      volume: '12',
      issue: '3',
    });
  });
});

it('숫자가 섞인 권호 문구도 파싱할 수 있는 정보만 보존한다', () => {
  const fields: SiteAdapter['fields'] = {
    volume: [{ selector: '.volume' }],
    issue: [{ selector: '.issue' }],
  };
  const document = doc('<span class="volume">No. 5</span><span class="issue">미상 6</span>');
  expect(readAdapterFields(document, { ...adapter, fields }, genericTextRules)).toEqual({});
  const noIssue = { ...fields };
  delete noIssue.issue;
  expect(readAdapterFields(document, { ...adapter, fields: noIssue }, genericTextRules)).toEqual({ issue: '5' });
});
