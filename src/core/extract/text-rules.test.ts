// 4.4(PLAN.md 10.2): 추출 글자 규칙. 한국어 페이지는 4.4 전 규칙 그대로, 그 밖의 페이지는 괄호·등호를 두고 저자 칸 하나를 한 명으로 읽는다.
import { describe, expect, it } from 'vitest';
import { highwireExtractor, openGraphExtractor } from './standard/extractors';
import { genericTextRules, textRulesFor } from './text-rules';
import { koTextRules } from '../locale/ko/rules';
import { fromSourced } from '../model/bib-item';
import { normalizeMetadata } from './paper-metadata';

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const url = new URL('https://example.org/a');

describe('textRulesFor', () => {
  it('한국어면 ko, 그 밖(und 포함)은 generic', () => {
    expect(textRulesFor('ko').id).toBe('ko');
    expect(textRulesFor('ko-KR').id).toBe('ko');
    expect(textRulesFor('en').id).toBe('generic');
    expect(textRulesFor('und').id).toBe('generic');
  });
});

describe('generic 규칙', () => {
  const rules = genericTextRules;
  it('괄호·등호를 그대로 둔다', () => {
    expect(rules.cleanName('Journal of Archaeological Science (JAS)')).toBe('Journal of Archaeological Science (JAS)');
    expect(rules.splitTitle('Energy = Mass: Revisiting Concrete')).toEqual({
      titleMain: 'Energy = Mass',
      titleSub: 'Revisiting Concrete',
    });
    expect(rules.normalizeJournalName('Nature (London)')).toBe('Nature (London)');
  });
  it('"성, 이름" 하나는 한 명으로 뒤집는다', () => {
    expect(rules.authorsFromList(['Smith, John', 'Doe, Jane A.', 'García-López, María'])).toEqual([
      'John Smith',
      'Jane A. Doe',
      'María García-López',
    ]);
    expect(rules.authorsFromList(['N P, J.', 'de Silva, A.B.'])).toEqual(['J. N P', 'A.B. de Silva']);
    expect(rules.splitAuthors('Smith, John')).toEqual(['John Smith']);
    expect(rules.splitAuthors('King, Martin Luther, Jr.')).toEqual(['King', 'Martin Luther', 'Jr.']);
  });
  it('저자 여럿의 목록은 ;, and, &, 쉼표로 나눈다', () => {
    expect(rules.splitAuthors('John Smith, Jane Doe and Bob Lee')).toEqual(['John Smith', 'Jane Doe', 'Bob Lee']);
    expect(rules.splitAuthors('Smith, John; Doe, Jane')).toEqual(['John Smith', 'Jane Doe']);
    expect(rules.splitAuthors('John Smith & Jane Doe')).toEqual(['John Smith', 'Jane Doe']);
    expect(rules.authorsFromList(['John Smith; Jane Doe'])).toEqual(['John Smith', 'Jane Doe']);
  });
  it('저자 이름의 소속 괄호·번호는 떼고, 한글 이름만 고르지 않는다', () => {
    expect(rules.cleanAuthorName('John Smith (MIT) 1')).toBe('John Smith');
    expect(rules.cleanAuthorName('Kim Minsu 김민수')).toBe('Kim Minsu 김민수');
    expect(koTextRules.cleanAuthorName('Kim Minsu 김민수')).toBe('김민수');
    expect(rules.cleanAuthorName(undefined)).toBe('');
    expect(rules.cleanAuthorName('Copyright 2025 All rights reserved')).toBe('');
    expect(rules.splitAuthors('Smith, Jr.')).toEqual(['Smith', 'Jr.']);
  });
});

describe('ko 규칙은 4.4 전과 같다', () => {
  it('한글 없는 괄호, 대등제목, 저자 칸 쉼표 나누기', () => {
    expect(koTextRules.cleanName('한국고고학보 (KJA)').trim()).toBe('한국고고학보');
    expect(koTextRules.splitTitle('성곽 연구 = A Study on Fortresses').titleMain).toBe('성곽 연구');
    expect(koTextRules.authorsFromList(['김철수 (서울대학교)', '이영희'])).toEqual(['김철수', '이영희']);
    expect(koTextRules.normalizeJournalName('한국고고학보 = Journal of Korean Archaeology')).toBe('한국고고학보');
  });
});

describe('추출기가 페이지 언어로 규칙을 고른다', () => {
  const english = doc(`<html lang="en">
    <meta name="citation_title" content="Energy = Mass: Revisiting Concrete">
    <meta name="citation_author" content="Smith, John"><meta name="citation_author" content="Doe, Jane">
    <meta name="citation_journal_title" content="Journal of Archaeological Science (JAS)">
    <meta property="og:site_name" content="ScienceDirect"><meta name="author" content="Elsevier"></html>`);
  it('영어 페이지(언어를 넘기지 않아도 문서에서 정한다)', () => {
    const item = fromSourced(highwireExtractor.extract({ document: english, url }) || {});
    expect(item.title).toBe('Energy = Mass');
    expect(item.author?.map((name) => name.literal)).toEqual(['John Smith', 'Jane Doe']);
    expect(item.containerTitle).toBe('Journal of Archaeological Science (JAS)');
    const og = fromSourced(openGraphExtractor.extract({ document: english, url }) || {});
    expect(og.containerTitle).toBeUndefined();
    expect(og.author).toBeUndefined();
  });
  it('같은 문서라도 부르는 쪽이 ko를 주면 한국어 규칙', () => {
    const item = fromSourced(highwireExtractor.extract({ document: english, url, language: 'ko' }) || {});
    expect(item.title).toBe('Energy');
    const og = fromSourced(openGraphExtractor.extract({ document: english, url, language: 'ko' }) || {});
    expect(og.containerTitle).toBe('ScienceDirect');
  });
});

describe('normalizeMetadata의 language', () => {
  const meta = { journalName: 'Journal of Archaeological Science (JAS)', authors: ['Kim Minsu 김민수'] };
  it('language가 없으면(4.4 전 메타데이터) 한국어 규칙', () => {
    expect(normalizeMetadata(meta)).toMatchObject({
      journalName: 'Journal of Archaeological Science',
      authors: ['김민수'],
    });
  });
  it('language가 한국어가 아니면 generic 규칙', () => {
    expect(normalizeMetadata({ ...meta, language: 'en' })).toMatchObject({
      journalName: 'Journal of Archaeological Science (JAS)',
      authors: ['Kim Minsu 김민수'],
      language: 'en',
    });
  });
});

describe('Crossref 제목도 페이지 언어의 규칙으로 나눈다', () => {
  it('영어 페이지는 등호를 두고, language가 없으면 4.4 전처럼 대등제목을 뗀다', async () => {
    const { parseCrossrefWork } = await import('./standard/crossref');
    const payload = { message: { title: ['Energy = Mass: Revisiting Concrete'] } };
    expect(parseCrossrefWork(payload, 'en').titleMain).toBe('Energy = Mass');
    expect(parseCrossrefWork(payload).titleMain).toBe('Energy');
  });
});

describe('isUsableTitle의 길이 상한', () => {
  it('한글이 있으면 180자, 없으면 300자', async () => {
    const { isUsableTitle } = await import('./text');
    expect(isUsableTitle(`가${'나'.repeat(180)}`)).toBe(false);
    expect(isUsableTitle(`가${'나'.repeat(170)}`)).toBe(true);
    expect(isUsableTitle(`Multi-proxy ${'reconstruction '.repeat(15)}`.trim())).toBe(true);
    expect(isUsableTitle('a'.repeat(301))).toBe(false);
  });
});
