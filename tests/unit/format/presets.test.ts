// 3.5(PLAN.md 9.3): 내장 프리셋. legacy 정의와 같고, 대표 자료 4종의 출력을 스냅숏으로 고정한다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromPaperMetadata, fromReportContext } from '../../../src/core/model/convert';
import { fromLegacyPaperSettings, fromLegacyReportSettings } from '../../../src/core/format/legacy-template';
import {
  BUILTIN_PAPER_PRESETS,
  BUILTIN_PRESETS,
  BUILTIN_REPORT_PRESETS,
  builtinPreset,
  DEFAULT_PRESET_IDS,
} from '../../../src/core/format/presets';
import { renderTemplate } from '../../../src/core/format/template';
import * as paperFilename from '../../helpers/legacy-paper-filename';
import * as metadata from '../../../src/legacy/paper/metadata';
import { PRESETS } from '../../fixtures/legacy-paper-presets';
import * as reportFilename from '../../helpers/legacy-report-filename';

const sep = (value: string) => ({ kind: 'separator', value });
const fld = (value: string) => ({ kind: 'field', value });
// legacy 보고서 옵션 화면(options.ts)의 내장 프리셋 정의
const LEGACY_REPORT_PRESETS: Record<string, unknown[]> = {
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
};

describe('built-in presets match the legacy definitions', () => {
  it('IDs are unique and builtin:*', () => {
    const ids = BUILTIN_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id.startsWith('builtin:'))).toBe(true);
    expect(BUILTIN_PAPER_PRESETS).toHaveLength(6);
    expect(BUILTIN_REPORT_PRESETS).toHaveLength(4);
  });
  for (const [name, legacy] of Object.entries(PRESETS)) {
    it(`paper ${name}`, () => {
      expect(builtinPreset(`builtin:${name}`)?.byType).toEqual(fromLegacyPaperSettings(legacy).template.byType);
    });
  }
  for (const [name, template] of Object.entries(LEGACY_REPORT_PRESETS)) {
    it(`report ${name}`, () => {
      expect(builtinPreset(`builtin:report-${name}`)?.byType.default).toEqual(
        fromLegacyReportSettings({ template }).template.byType.default,
      );
    });
  }
  it('default preset IDs are the legacy default templates', () => {
    const paperDefault = (paperFilename as unknown as { DEFAULT_TEMPLATE: unknown[] }).DEFAULT_TEMPLATE;
    expect(builtinPreset(DEFAULT_PRESET_IDS.paper)?.byType.default).toEqual(
      fromLegacyPaperSettings({ template: paperDefault, includePages: PRESETS.default.includePages }).template.byType
        .default,
    );
    expect(builtinPreset(DEFAULT_PRESET_IDS.report)?.byType.default).toEqual(
      fromLegacyReportSettings({ template: LEGACY_REPORT_PRESETS.citation }).template.byType.default,
    );
  });
});

// 9.3의 대표 자료 4종: 일반 논문, 다인 공저, 학위논문, 보고서
const extract = (html: string, url: string) =>
  (
    metadata as unknown as { extractFromDocumentPipeline(doc: Document, url: string): Record<string, unknown> }
  ).extractFromDocumentPipeline(new DOMParser().parseFromString(html, 'text/html'), url);
const items = {
  일반논문: fromPaperMetadata(
    extract(
      fs.readFileSync('e2e/fixtures/riss.html', 'utf8'),
      'https://www.riss.kr/search/detail/DetailView.do?control_no=A',
    ),
  ),
  다인공저: fromPaperMetadata({
    authors: ['이차원', 'Lee ChaWon', '김철수', 'John Smith', '박영희', '최민수', '정다은', '한지민'],
    titleMain: '공저 논문',
    journalName: '학보',
    volume: '7',
    issue: '2',
    year: '2020',
    publisher: '학회',
    pageFirst: '1',
    pageLast: '9',
  }),
  학위논문: fromPaperMetadata(
    extract(
      `<html><head><title>학위논문 제목</title></head><body><section id="thesisInfoDiv"><h3 class="title">학위논문 제목</h3><ul>
      <li><span class="strong">저자</span> 홍길동</li>
      <li><span class="strong">학위논문사항</span> 한국대학교 일반대학원, 고고학과, 국내석사, 2025</li>
      <li><span class="strong">발행년도</span> 2025</li></ul></section></body></html>`,
      'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09',
    ),
  ),
  보고서: fromReportContext({
    reportTitle: '정읍 고부구읍성',
    year: '2009',
    agency: '전북문화재연구원',
    permitNumber: '2024-0607',
    siteName: '고부구읍성',
  }),
};

describe('built-in preset outputs (snapshot, 10 presets × 4 items)', () => {
  for (const preset of BUILTIN_PRESETS) {
    for (const [label, item] of Object.entries(items)) {
      it(`${preset.id} / ${label}`, () => {
        expect(renderTemplate(preset, item)).toMatchSnapshot();
      });
    }
  }
});
