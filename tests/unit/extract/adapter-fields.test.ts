// 4.6(PLAN.md 10.3): 사이트 어댑터의 선언형 필드 규칙(fields)을 읽어 site-adapter 출처로 낸다.
import { describe, expect, it } from 'vitest';
import { extractPaper } from '../../../src/core/extract/paper';
import { readAdapterFields } from '../../../src/core/extract/sites/adapter-fields';
import { genericTextRules } from '../../../src/core/extract/text-rules';
import type { SiteAdapter } from '../../../src/core/sites/adapter';
import { koTextRules } from '../../../src/core/locale/ko/rules';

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
