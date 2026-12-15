// 3.3(PLAN.md 9.2): 새 템플릿 엔진. 규칙 단위 테스트와 legacy 엔진과의 같음 검사.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BibItem } from '../model/bib-item';
import { fromPaperMetadata, fromReportContext } from '../model/convert';
import { fromLegacyPaperSettings, fromLegacyReportSettings } from './legacy-template';
import { renderTemplate, renderTemplateText, renderTokens, type Template, type Token } from './template';

import { PRESETS } from '../../../tests/fixtures/paper-migration-presets';
import * as reportFilename from '../../../tests/helpers/report-filename-adapter';
import { extractPaperMetadata } from '../extract/paper-document';

const f = (field: string, options?: object): Token =>
  ({ kind: 'field', field, ...(options ? { options } : {}) }) as Token;
const t = (text: string): Token => ({ kind: 'text', text });
const item: BibItem = {
  type: 'article-journal',
  title: '제목',
  author: [{ literal: '김영희' }, { literal: '박철수' }],
  issued: { year: 2025 },
  containerTitle: '학보',
  volume: '3',
  issue: '1',
};
const tpl = (tokens: Token[], extra: Partial<Template> = {}): Template => ({
  id: 'x',
  name: 'x',
  locale: 'ko',
  byType: { default: tokens },
  ...extra,
});

describe('render rules', () => {
  it('text는 양옆에 값이 있을 때만, 연속이면 마지막 것만', () => {
    expect(renderTokens([t('<'), f('authors'), t(', '), f('doi'), t(' / '), f('year'), t('>')], item).text).toBe(
      '김영희·박철수 / 2025',
    );
  });
  it('group은 안이 비면 prefix·suffix까지 빠진다', () => {
    const tokens = [f('authors'), t(' '), { kind: 'group', prefix: '(', suffix: ')', tokens: [f('year')] } as Token];
    expect(renderTemplate(tpl(tokens), item)).toBe('김영희·박철수 (2025)');
    expect(renderTemplate(tpl(tokens), { ...item, issued: undefined })).toBe('김영희·박철수');
  });
  it('literal은 늘 있는 값이다', () => {
    expect(renderTemplate(tpl([{ kind: 'literal', text: '발굴' }, t('_'), f('year')]), item)).toBe('발굴_2025');
  });
  it('필드 옵션: wrap, maxAuthors, joiner, truncate', () => {
    expect(renderTemplate(tpl([f('title', { wrap: 'quotes' })]), item)).toBe('“제목”');
    expect(renderTemplate(tpl([f('authors', { maxAuthors: 1 })]), item)).toBe('김영희 외 1명');
    expect(renderTemplate(tpl([f('authors', { maxAuthors: 1 })], { locale: 'en' }), item)).toBe('김영희 et al.');
    expect(renderTemplate(tpl([f('authors', { joiner: ', ' })]), item)).toBe('김영희, 박철수');
    expect(renderTemplate(tpl([f('journal', { truncate: 3 })]), item)).toBe('『학보');
    expect(renderTemplate(tpl([f('title', { wrap: 'none', truncate: 10 })]), item)).toBe('제목');
  });
  it('유형별 템플릿과 인용문용 템플릿', () => {
    const template = tpl([f('title')], {
      byType: { default: [f('title')], thesis: [f('authors')] },
      citation: { default: [f('year')] },
    });
    expect(renderTemplate(template, { ...item, type: 'thesis' })).toBe('김영희·박철수');
    expect(renderTemplate(template, item, {}, 'citation')).toBe('2025');
    expect(renderTemplate(tpl([f('title')]), item, {}, 'citation')).toBe('「제목」');
  });
  it('결과가 비면 제목 → 원래 파일명 → 기본 이름', () => {
    const empty = tpl([f('doi')]);
    expect(renderTemplate(empty, item)).toBe('제목');
    expect(renderTemplate(empty, { type: 'unknown' }, { originalFilename: 'scan.pdf' })).toBe('scan');
    expect(renderTemplate(empty, { type: 'unknown' })).toBe('논문');
    expect(renderTemplate(empty, { type: 'report' })).toBe('보고서');
  });
  it('자료 유형과 기본 양식이 모두 없으면 빈 텍스트로 처리한다', () => {
    const template = tpl([], { byType: { thesis: [f('title')] } as unknown as Template['byType'] });
    expect(renderTemplateText(template, item)).toBe('');
    expect(renderTemplate(template, item)).toBe('제목');
  });
});

// 4.4(PLAN.md 10.2): 출력 서식 로케일. ko는 4.4 전과 같고, en은 권호·쪽·괄호·저자 구분자도 영어로 쓴다.
describe('output locale', () => {
  const en = (tokens: Token[]) => tpl(tokens, { locale: 'en' });
  const english: BibItem = {
    type: 'article-journal',
    title: 'Roman Concrete',
    author: [{ literal: 'John Smith' }, { literal: 'Jane Doe' }],
    containerTitle: 'Journal of Archaeological Science',
    page: '101-118',
  };
  it('국내 서지에서 짝이 0인 권·호는 남은 값의 단위를 구분한다', () => {
    const format = tpl([f('volumeIssue')]);
    expect(renderTemplate(format, { ...item, volume: '5', issue: '0' })).toBe('제5권');
    expect(renderTemplate(format, { ...item, volume: '0', issue: '75' })).toBe('제75호');
    expect(renderTokens([f('volumeIssue')], { ...item, volume: '0', issue: '0' }).text).toBe('');
  });
  it('ko: 제N호, N쪽, 「」『』, 가운뎃점', () => {
    expect(renderTemplate(tpl([f('volumeIssue')]), { ...item, issue: undefined })).toBe('제3호');
    expect(renderTemplate(tpl([f('volumeIssue')]), { ...item, volume: undefined })).toBe('제1호');
    expect(renderTemplate(tpl([f('pages')]), english)).toBe('101-118쪽');
    expect(renderTemplate(tpl([f('authors'), t(', '), f('title'), t(', '), f('journal')]), english)).toBe(
      'John Smith·Jane Doe, 「Roman Concrete」, 『Journal of Archaeological Science』',
    );
  });
  it('en: vol./no., pp./p., 따옴표 제목, 괄호 없는 학술지, " & "', () => {
    expect(renderTemplate(en([f('volumeIssue')]), { ...item, issue: undefined })).toBe('vol. 3');
    expect(renderTemplate(en([f('volumeIssue')]), { ...item, volume: undefined })).toBe('no. 1');
    expect(renderTemplate(en([f('volumeIssue')]), item)).toBe('3(1)');
    expect(renderTemplate(en([f('pages')]), english)).toBe('pp. 101-118');
    expect(renderTemplate(en([f('pages')]), { ...english, page: '45' })).toBe('p. 45');
    expect(renderTemplate(en([f('authors'), t(', '), f('title'), t(', '), f('journal')]), english)).toBe(
      'John Smith & Jane Doe, “Roman Concrete”, Journal of Archaeological Science',
    );
    expect(renderTemplate(en([f('title')]), { ...english, type: 'thesis' })).toBe('“Roman Concrete”');
    expect(renderTemplate(en([f('title')]), { ...english, type: 'report' })).toBe('Roman Concrete');
  });
  it('인용문 토큰이 없는 en 프리셋의 기본 인용문도 en으로 그린다', async () => {
    const { renderPaperPresetCitation } = await import('./render');
    const meta = {
      authors: ['A', 'B', 'C', 'D', 'E', 'F'],
      titleMain: 'Roman Concrete',
      year: '2021',
      pageFirst: '1',
      pageLast: '9',
    };
    expect(renderPaperPresetCitation(meta, tpl([f('title')], { locale: 'en' }))).toBe(
      'A et al., 2021, “Roman Concrete”, pp. 1-9',
    );
    expect(renderPaperPresetCitation(meta, tpl([f('title')]))).toBe('A 외 5명, 2021, 「Roman Concrete」, 1-9쪽');
  });
  it('템플릿의 wrap·joiner는 로케일 기본값보다 앞선다', () => {
    expect(renderTemplate(en([f('title', { wrap: 'single-corner' })]), english)).toBe('「Roman Concrete」');
    expect(renderTemplate(en([f('authors', { joiner: '·' })]), english)).toBe('John Smith·Jane Doe');
  });
});

describe('legacy conversion', () => {
  it('짝이 맞는 괄호는 group, 짝 없는 괄호는 text, 모르는 필드는 버리고 적는다', () => {
    const { template, dropped } = fromLegacyPaperSettings({
      template: [
        { kind: 'field', value: 'authors' },
        { kind: 'separator', value: 'openParen' },
        { kind: 'field', value: 'year' },
        { kind: 'separator', value: 'closeParen' },
        { kind: 'separator', value: 'closeParen' },
        { kind: 'field', value: 'pageUrl' },
      ],
    });
    expect(template.byType.default).toEqual([
      f('authors'),
      { kind: 'group', prefix: '(', suffix: ')', tokens: [f('year')] },
      t(')'),
    ]);
    expect(dropped).toEqual(['pageUrl']);
  });
  it('보고서 괄호도 짝으로 동작한다(B12)', () => {
    const { template } = fromLegacyReportSettings({
      template: [
        { kind: 'field', value: 'agency' },
        { kind: 'separator', value: 'openParen' },
        { kind: 'field', value: 'year' },
        { kind: 'separator', value: 'closeParen' },
      ],
    });
    expect(renderTemplate(template, { type: 'report', publisher: '기관' })).toBe('기관');
    expect(renderTemplate(template, { type: 'report', publisher: '기관', issued: { year: 2009 } })).toBe('기관(2009)');
  });
});

// ── legacy 엔진과 같은 결과 ──
const extract = (html: string, url: string) =>
  extractPaperMetadata(new DOMParser().parseFromString(html, 'text/html'), url);
const fixture = (name: string, url: string) => extract(fs.readFileSync(`e2e/fixtures/${name}.html`, 'utf8'), url);
const thesisHtml = `<html><head><title>학위논문 제목</title></head><body>
  <section id="thesisInfoDiv"><h3 class="title">학위논문 제목</h3><ul>
  <li><span class="strong">저자</span> 홍길동</li>
  <li><span class="strong">학위논문사항</span> 한국대학교 일반대학원, 고고학과, 국내석사, 2025</li>
  <li><span class="strong">발행년도</span> 2025</li></ul></section></body></html>`;
const paperSamples: Array<[string, Record<string, unknown>]> = [
  ['RISS 학술지(부제)', fixture('riss', 'https://www.riss.kr/search/detail/DetailView.do?control_no=A')],
  ['KCI 학술지', fixture('kci', 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?x=1')],
  ['dCollection 공저', fixture('dcollection', 'https://scholar.dcollection.net/srch/srchDetail/200000611177')],
  ['학위논문', extract(thesisHtml, 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09')],
  [
    '다인 공저·로마자 중복',
    {
      authors: ['이차원', 'Lee ChaWon', '김철수', 'John Smith', '박영희', '최민수', '정다은', '한지민'],
      titleMain: '공저 논문',
      journalName: '학보',
      volume: '7',
      year: '2020',
      publisher: '학회',
      pageFirst: '1',
      pageLast: '9',
    },
  ],
  ['연도 없음', { authors: ['김영희'], titleMain: '제목', journalName: '학보', issue: '4', publisher: '학회' }],
];

// 3.3에서 legacy 엔진과 같음을 확인했고(5ce4d46), 3.4에서 legacy 함수가 이 엔진을 부르게 되어 그 비교는 자기 자신과의
// 비교가 됐다. 그때의 결과를 스냅숏으로 고정해 회귀를 잡는다.
describe('built-in paper presets (snapshot of the legacy-equal output, 6 presets × 6 samples)', () => {
  for (const [presetName, preset] of Object.entries(PRESETS)) {
    for (const thesisDeptMode of ['none', 'plain']) {
      for (const [label, meta] of paperSamples) {
        it(`${presetName} / ${thesisDeptMode} / ${label}`, () => {
          const { template } = fromLegacyPaperSettings({ ...preset, thesisDeptMode });
          expect(renderTemplate(template, fromPaperMetadata(meta))).toMatchSnapshot();
        });
      }
    }
  }
  it('괄호 모드 설정', () => {
    const settings = { ...PRESETS.default, titleBracketMode: 'angle', journalBracketMode: 'none', includePages: true };
    const meta = paperSamples[0]?.[1] as Record<string, unknown>;
    expect(renderTemplate(fromLegacyPaperSettings(settings).template, fromPaperMetadata(meta))).toMatchSnapshot();
  });
});

const sep = (value: string) => ({ kind: 'separator', value });
const fld = (value: string) => ({ kind: 'field', value });
const reportPresets: Record<string, unknown[]> = {
  citation: (reportFilename as unknown as { DEFAULT_TEMPLATE: unknown[] }).DEFAULT_TEMPLATE,
  title: [fld('reportTitle')],
  archive: [fld('agency'), sep('space'), fld('year'), sep('space'), fld('reportTitle')],
  permit: [
    fld('permitNumber'),
    sep('space'),
    fld('agency'),
    sep('commaSpace'),
    fld('year'),
    sep('commaSpace'),
    fld('reportTitle'),
  ],
  custom: [{ kind: 'text', value: '발굴' }, sep('underscore'), fld('siteName'), sep('hyphen'), fld('sequenceNumber')],
};
const reportSamples: Array<[string, Record<string, unknown>]> = [
  [
    '보고서 전체',
    {
      reportTitle: '정읍 고부구읍성',
      year: '2009',
      agency: '전북문화재연구원',
      permitNumber: '2024-0607',
      siteName: '고부구읍성',
      sequenceNumber: '2',
      originalFilename: '정읍 고부구읍성.pdf',
    },
  ],
  ['기관 없음', { reportTitle: '경주 월성 발굴조사 보고서', year: '2021', originalFilename: 'a.pdf' }],
];

describe('built-in report presets (snapshot of the legacy-equal output)', () => {
  for (const [presetName, template] of Object.entries(reportPresets)) {
    for (const [label, context] of reportSamples) {
      it(`${presetName} / ${label}`, () => {
        const legacyApi = reportFilename as unknown as {
          withDerivedContext(c: unknown): Record<string, unknown>;
          sanitizeFilenameBase(v: string, max: number, bytes: number): string;
        };
        const converted = fromLegacyReportSettings({ template }).template;
        const rendered = renderTemplate(converted, fromReportContext(legacyApi.withDerivedContext(context)));
        expect(legacyApi.sanitizeFilenameBase(rendered, 180, 0)).toMatchSnapshot();
      });
    }
  }
});
