// 5.5: 축약 개요와, 모델이 고른 번호에서 확장이 만드는 어댑터. 한 페이지(A)에서 배워 같은 사이트의 다른 페이지(B)에서 읽는다.
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLearnedAdapter, buildOutline, labelFor, selectorFor } from './learn-outline';
import { extractPaperMetadata } from '../extract/paper-document';
import { setPageUserAdapter } from '../sites/user-adapter-store';
import * as userAdapter from '../sites/user-adapter';

const HOST = 'journal.hanbit.example.org';
const page = (name: string) =>
  new DOMParser().parseFromString(fs.readFileSync(`tests/fixtures/learn/${name}.html`, 'utf8'), 'text/html');
const doc = (html: string) => new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html');

afterEach(() => setPageUserAdapter('', null));

/** 개요에서 글자로 번호를 찾는다(모델이 고르는 흉내) */
function indexOf(outline: { elements: Element[] }, text: string): number {
  return outline.elements.findIndex((el) => el.textContent?.trim() === text);
}

describe('축약 개요', () => {
  it('자식 글자는 별도 요소로 보고 동적으로 생성된 숫자 클래스는 개요에서 제외한다', () => {
    const paper = doc('<h2 class="paper-title dynamic123">논문 제목 <span>부제</span></h2>');
    const outline = buildOutline(paper);
    expect(outline.text).toContain('h2.paper-title "논문 제목"');
    expect(outline.text).toContain('span "부제"');
    expect(outline.text).not.toContain('dynamic123');
    expect(outline.elements).toHaveLength(2);
  });
  it('숨김 탐색 영역은 제외하고 긴 글과 전체 항목 수를 제한한다', () => {
    const long = '가'.repeat(120);
    const paper = doc(`<div role="navigation"><p>숨길 탐색</p></div><p>${long}</p>`);
    const outline = buildOutline(paper);
    expect(outline.text).not.toContain('숨길 탐색');
    expect(outline.text).toContain(`${'가'.repeat(100)}…`);
    expect(outline.text).not.toContain(long);

    const tooShort = buildOutline(doc('<p>너무 긴 제목</p>'), 5);
    expect(tooShort.elements).toEqual([]);
    const many = doc(Array.from({ length: 205 }, (_, i) => `<p>문단 ${i}</p>`).join(''));
    expect(buildOutline(many, 100_000).elements).toHaveLength(200);
  });

  it('설명 목록과 표에서 유효한 라벨만 읽는다', () => {
    const paper = doc(
      '<dl><dd>라벨 없음</dd><dt>저자</dt><dd>김민수</dd></dl><table><tr><td>첫 칸</td><td>둘째 칸</td></tr></table>',
    );
    const entries = paper.querySelectorAll('dd');
    expect(labelFor(entries[0] as Element)).toBe('');
    expect(labelFor(entries[1] as Element)).toBe('저자');
    expect(labelFor(paper.querySelector('td') as Element)).toBe('');
    expect(labelFor(paper.querySelectorAll('td')[1] as Element)).toBe('첫 칸');
  });

  it('스크립트가 만든 표 행의 첫 요소가 셀이 아니면 이를 서지 라벨로 쓰지 않는다', () => {
    const paper = doc('<table><tbody><tr></tr></tbody></table>');
    const row = paper.querySelector('tr')!;
    const decoration = paper.createElement('span');
    decoration.textContent = '장식 문구';
    const value = paper.createElement('td');
    value.textContent = '김민수';
    row.append(decoration, value);
    expect(labelFor(value)).toBe('');
  });

  it('설명 목록에서 중간 요소를 건너뛰고 라벨을 찾으며 body가 없으면 빈 개요를 만든다', () => {
    const paper = doc('<dl><dt>발행기관</dt><dd>첫 값</dd><dd>둘째 값</dd></dl>');
    expect(labelFor(paper.querySelectorAll('dd')[1] as Element)).toBe('발행기관');
    paper.body.remove();
    expect(buildOutline(paper)).toEqual({ text: '', elements: [] });
  });

  it('번호·태그·클래스·글자, 표 값의 라벨을 적고 nav·footer·script는 뺀다', () => {
    const outline = buildOutline(page('journal-a'));
    expect(outline.text).toContain('h2.paper-heading "조선 후기 읍성 축조와 지방 재정"');
    expect(outline.text).toMatch(/\[\d+\] td "한빛사학" \(label: 간행물\)/);
    expect(outline.text).not.toContain('소개');
    expect(outline.text).not.toContain('breadcrumb');
    expect(outline.text).not.toContain('© 한빛학회');
    expect(outline.text.split('\n')).toHaveLength(outline.elements.length);
  });

  it('글자 수 상한을 넘지 않는다', () => {
    const many = Array.from({ length: 500 }, (_, i) => `<p class="x">문단 ${i} ${'가'.repeat(50)}</p>`).join('');
    const outline = buildOutline(doc(many), 1000);
    expect(outline.text.length).toBeLessThanOrEqual(1000);
    expect(outline.elements.length).toBeGreaterThan(0);
  });
});

describe('고른 번호 → 어댑터', () => {
  it('클래스 선택자가 불충분하면 itemprop이나 안정적인 id로 구분한다', () => {
    const paper = doc(
      '<p>다른 제목</p><p itemprop="headline">선택 제목</p><span>다른 저자</span><span id="author">선택 저자</span>',
    );
    expect(selectorFor(paper, [])).toBe('');
    expect(selectorFor(paper, [paper.querySelector('[itemprop]') as Element])).toBe('[itemprop="headline"]');
    expect(selectorFor(paper, [paper.querySelector('#author') as Element])).toBe('#author');
  });

  it('공통 클래스로 구분할 수 없으면 두 클래스를 결합한 선택자를 만든다', () => {
    const paper = doc(
      '<section><div><p class="title">다른 제목</p><p class="title selected">선택 제목</p></div></section>',
    );
    const target = paper.querySelector('.selected') as Element;
    expect(selectorFor(paper, [target])).toBe('p.selected');
    const shared = doc(
      '<section><div><p class="title">첫 제목</p><p class="selected">둘째 제목</p><p class="title selected">선택 제목</p></div></section>',
    );
    expect(selectorFor(shared, [shared.querySelector('p.title.selected') as Element])).toBe('p.title.selected');
  });

  it('제목 요소에 클래스가 없으면 안정적인 부모 범위로 다른 문단과 구분한다', () => {
    const paper = doc('<p>다른 글</p><section class="paper"><div class="details"><p>선택 제목</p></div></section>');
    const target = paper.querySelector('.details p') as Element;
    const selector = selectorFor(paper, [target]);
    expect(selector).toBe('div.details p');
    const next = doc('<p>다른 글</p><section class="paper"><div class="details"><p>다음 논문</p></div></section>');
    expect(next.querySelector(selector)?.textContent).toBe('다음 논문');
  });

  it('A에서 배운 어댑터가 B에서 읽힌다(선택자·표 라벨)', () => {
    const a = page('journal-a');
    const outline = buildOutline(a);
    const built = buildLearnedAdapter(a, outline, {
      title: [indexOf(outline, '조선 후기 읍성 축조와 지방 재정')],
      subtitle: [indexOf(outline, '경상도 사례를 중심으로')],
      author: [indexOf(outline, '김민수'), indexOf(outline, '이서연')],
      containerTitle: [indexOf(outline, '한빛사학')],
      // 실제 내장 모델이 발행년월과 권호, 수록면을 빠뜨린 경우
    });
    expect(built).toEqual({
      ok: true,
      adapter: {
        fields: {
          title: [{ selector: 'h2.paper-heading' }],
          subtitle: [{ selector: 'p.paper-subheading' }],
          author: [{ selector: 'span.writer-name', all: true }],
        },
        labels: { 간행물: 'containerTitle', 발행년월: 'year', 권호: 'volume', 수록면: 'page' },
      },
      preview: {
        title: '조선 후기 읍성 축조와 지방 재정',
        subtitle: '경상도 사례를 중심으로',
        author: '김민수;이서연',
        containerTitle: '한빛사학',
        year: '2021.09',
        volume: '12',
        issue: '3',
        page: '45-78',
      },
    });
    if (!built.ok) return;
    setPageUserAdapter(HOST, built.adapter);
    expect(extractPaperMetadata(page('journal-b'), `https://${HOST}/article/view?id=90551`)).toMatchObject({
      titleMain: '고려 시대 사찰 기와의 편년 연구',
      authors: ['박지훈'],
      journalName: '한빛사학',
      year: '2023',
      volume: '14',
      issue: '1',
      pageFirst: '101',
      pageLast: '130',
    });
  });

  it('dl 목록형 영문 사이트: A에서 배워 B에서 읽는다(dt 라벨)', () => {
    const a = page('press-a');
    const outline = buildOutline(a);
    const built = buildLearnedAdapter(a, outline, {
      title: [indexOf(outline, 'Pottery exchange networks in the Late Bronze Age uplands')],
      author: [indexOf(outline, 'Helen Marsh'), indexOf(outline, 'Tomás Ibarra'), indexOf(outline, 'Ruth Okafor')],
      containerTitle: [indexOf(outline, 'Upland Archaeology Review')],

      DOI: [indexOf(outline, '10.5555/uar.2019.0182')],
    });
    expect(built.ok && built.adapter).toEqual({
      fields: {
        title: [{ selector: 'h1.record-title' }],
        author: [{ selector: 'a.author-link', all: true }],
      },
      labels: { Journal: 'containerTitle', Published: 'year', DOI: 'DOI', Pages: 'page' },
    });
    if (!built.ok) return;
    setPageUserAdapter('press.northfield.example.org', built.adapter);
    expect(
      extractPaperMetadata(page('press-b'), 'https://press.northfield.example.org/article/view?id=2'),
    ).toMatchObject({
      titleMain: 'Iron smelting debris from a hillfort ditch',
      authors: ['Marcus Lindqvist'],
      journalName: 'Upland Archaeology Review',
      year: '2022',
      doi: '10.5555/uar.2022.0011',
    });
  });

  it('이 페이지에만 맞는 모양(숫자 id)밖에 없으면 선택자를 만들지 않는다', () => {
    const d = doc('<div><span>다른 글</span></div><div><span id="art-48213">제목 같은 글</span></div>');
    const target = d.getElementById('art-48213') as Element;
    expect(selectorFor(d, [target])).toBe('');
  });

  it('범위 밖 번호·쓸 만한 제목도 저자도 없으면 실패한다', () => {
    const a = page('journal-a');
    const outline = buildOutline(a);
    expect(buildLearnedAdapter(a, outline, { title: [9999] })).toEqual({ ok: false, reason: 'nothing-found' });
    // 권호만 읽히고 제목·저자가 없다
    expect(buildLearnedAdapter(a, outline, { volume: [indexOf(outline, '제12권 제3호')] })).toEqual({
      ok: false,
      reason: 'nothing-found',
    });
  });

  it('만들어진 규칙이 최종 검사를 통과하지 못하면 미리보거나 저장 가능한 결과를 내지 않는다', () => {
    const paper = doc('<h2 class="paper-title">고려 시대 연구</h2>');
    const outline = buildOutline(paper);
    const validate = vi
      .spyOn(userAdapter, 'checkLearnedAdapter')
      .mockReturnValueOnce({ ok: false, errors: ['invalid'] });
    try {
      expect(buildLearnedAdapter(paper, outline, { title: [0] })).toEqual({ ok: false, reason: 'invalid' });
    } finally {
      validate.mockRestore();
    }
  });

  it('같은 요소를 두 칸에 고르면 앞 칸에만 쓴다(부제를 호로도 고른 경우)', () => {
    const a = page('journal-a');
    const outline = buildOutline(a);
    const subtitle = indexOf(outline, '경상도 사례를 중심으로');
    const built = buildLearnedAdapter(a, outline, {
      title: [indexOf(outline, '조선 후기 읍성 축조와 지방 재정')],
      subtitle: [subtitle],
      issue: [subtitle],
    });
    expect(built.ok && built.adapter.fields?.issue).toBeUndefined();
    expect(built.ok && built.preview.issue).toBeUndefined();
  });
});

it('KCI 영문 대등제목과 인용지수 조회 링크를 부제와 학술지로 학습하지 않는다', () => {
  const paper = doc(`<h4><strong id="artiTitle">몽촌토성의 성격과 기능</strong>
    <small class="eng">The Nature and Functions of Mongchontoseong</small></h4>
    <a class="ico_graph">이 학술지 인용지수 조회</a>`);
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '몽촌토성의 성격과 기능')],
    subtitle: [indexOf(outline, 'The Nature and Functions of Mongchontoseong')],
    containerTitle: [indexOf(outline, '이 학술지 인용지수 조회')],
  });
  expect(result.ok && result.preview).toEqual({ title: '몽촌토성의 성격과 기능' });
  expect(result.ok && Object.keys(result.adapter.fields ?? {})).toEqual(['title']);
});

it('오류신고 링크를 저자로 쓰지 않고 DOI 미리보기는 추출 결과와 일치한다', () => {
  const paper = doc(
    '<h2>백제학 연구의 흐름</h2><a class="report">오류신고</a><p class="cite">학보 53, doi: 10.23269/jbs.2025..53.5</p>',
  );
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, { title: [0], author: [1], DOI: [2] });
  expect(result.ok && result.preview).toEqual({ title: '백제학 연구의 흐름', DOI: '10.23269/jbs.2025..53.5' });
});

it.each(['volume', 'issue', 'both'])('권호 한 칸을 %s로 지정해도 한 규칙으로 두 값을 미리 본다', (field) => {
  const a = page('journal-a');
  const outline = buildOutline(a);
  const cell = indexOf(outline, '제12권 제3호');
  const built = buildLearnedAdapter(a, outline, {
    title: [indexOf(outline, '조선 후기 읍성 축조와 지방 재정')],
    volume: field === 'issue' ? [] : [cell],
    issue: field === 'volume' ? [] : [cell],
  });
  expect(built).toMatchObject({
    ok: true,
    adapter: { labels: { 권호: 'volume' } },
    preview: { volume: '12', issue: '3' },
  });
});

it('권만 있는 값을 명시적으로 선택하면 호를 지어내지 않는다', () => {
  const paper = doc('<h2>고려 시대 연구</h2><table><tr><th>권</th><td>제12권</td></tr></table>');
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '고려 시대 연구')],
    volume: [indexOf(outline, '제12권')],
  });
  expect(result.ok && result.preview).toEqual({ title: '고려 시대 연구', volume: '제12권' });
});

it.each([
  '<tr><th>권호</th><td>제12권</td></tr>',
  '<tr><th>권호</th><td>제12권 제3호</td></tr><tr><th>권호</th><td>제13권 제4호</td></tr>',
  '</table><table><tr><th>권호</th><td>제99권 제9호</td></tr>',
])('불완전하거나 중복된 권호 및 다른 표의 권호는 자동 보완하지 않는다 %#', (rows) => {
  const paper = doc(
    `<h2 class="paper-title">고려 시대 연구</h2><table><tr><th>간행물</th><td>한빛사학</td></tr>${rows}</table>`,
  );
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '고려 시대 연구')],
    containerTitle: [indexOf(outline, '한빛사학')],
  });
  expect(result.ok && result.preview).toEqual({ title: '고려 시대 연구', containerTitle: '한빛사학' });
});

it('내장 모델이 부제를 호로 골라도 명시된 권호만 저장하고 나누어 보여 준다', () => {
  const paper = page('journal-a');
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '조선 후기 읍성 축조와 지방 재정')],
    volume: [indexOf(outline, '제12권 제3호')],
    issue: [indexOf(outline, '경상도 사례를 중심으로')],
  });
  expect(result).toMatchObject({
    ok: true,
    preview: { volume: '12', issue: '3' },
    adapter: { labels: { 권호: 'volume' } },
  });
  expect(result.ok && result.adapter.fields?.issue).toBeUndefined();
});

it('수록면을 다른 필드로 잘못 골라도 쪽 범위로만 저장한다', () => {
  const paper = page('journal-a');
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '조선 후기 읍성 축조와 지방 재정')],
    year: [indexOf(outline, '45-78')],
    page: [indexOf(outline, '2021.09')],
  });
  expect(result).toMatchObject({ ok: true, preview: { page: '45-78' }, adapter: { labels: { 수록면: 'page' } } });
  expect(result.ok && result.preview.year).toBe('2021.09');
});

it.each([
  '<tr><th>수록면</th><td>78-45</td></tr>',
  '<tr><th>수록면</th><td>총 34쪽</td></tr>',
  '<tr><th>수록면</th><td>1-5</td></tr><tr><th>수록면</th><td>11-15</td></tr>',
  '</table><table><tr><th>수록면</th><td>1-5</td></tr>',
])('모호한 쪽 정보나 다른 표의 쪽 범위는 보완하지 않는다 %#', (rows) => {
  const paper = doc(
    `<h2 class="paper-title">고려 시대 연구</h2><table><tr><th>간행물</th><td>한빛사학</td></tr>${rows}</table>`,
  );
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '고려 시대 연구')],
    containerTitle: [indexOf(outline, '한빛사학')],
  });
  expect(result.ok && result.preview).toEqual({ title: '고려 시대 연구', containerTitle: '한빛사학' });
});

it('발행년월을 다른 칸으로 잘못 고르면 연도 규칙으로만 저장한다', () => {
  const paper = page('journal-a');
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '조선 후기 읍성 축조와 지방 재정')],
    subtitle: [indexOf(outline, '2021.09')],
    year: [indexOf(outline, '경상도 사례를 중심으로')],
  });
  expect(result).toMatchObject({ ok: true, preview: { year: '2021.09' }, adapter: { labels: { 발행년월: 'year' } } });
  expect(result.ok && result.preview.subtitle).toBeUndefined();
});

it.each([
  '<tr><th>접수일</th><td>2020.01</td></tr>',
  '<tr><th>발행연도</th><td>2020–2022</td></tr>',
  '<tr><th>발행일</th><td>2021.09</td></tr><tr><th>발행일</th><td>2022.01</td></tr>',
  '</table><table><tr><th>발행년월</th><td>2021.09</td></tr>',
])('접수일, 모호한 연도, 다른 표의 연도는 자동 보완하지 않는다 %#', (rows) => {
  const paper = doc(
    `<h2 class="paper-title">고려 시대 연구</h2><table><tr><th>간행물</th><td>한빛사학</td></tr>${rows}</table>`,
  );
  const outline = buildOutline(paper);
  const result = buildLearnedAdapter(paper, outline, {
    title: [indexOf(outline, '고려 시대 연구')],
    containerTitle: [indexOf(outline, '한빛사학')],
  });
  expect(result.ok && result.preview).toEqual({ title: '고려 시대 연구', containerTitle: '한빛사학' });
});
