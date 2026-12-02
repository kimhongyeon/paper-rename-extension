// 4.10c(PLAN.md 10.4): 헤리포 실제 화면(V27, 2026-12-02)의 메타 태그를 범용 추출기가 읽는다. 헤리포 전용 규칙은 없다.
// 픽스처의 head는 실제 화면의 메타 태그·JSON-LD 그대로이고 body는 줄였다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as metadata from '../../../src/legacy/paper/metadata';
import { isScholarlyPage } from '../../../src/core/extract/scholarly';
import { BUILTIN_PAPER_PRESETS } from '../../../src/core/format/presets';
import { renderPaperPresetText } from '../../../src/core/format/render';
import type { Template } from '../../../src/core/format/template';
import { findAdapter } from '../../../src/core/sites/adapter-match';
import { fromPaperMetadata, toPaperMetadata } from '../../../src/core/model/convert';
import { parseHighwireMetaTags } from '../../../src/core/extract/standard/meta-tags';

const legacy = metadata as unknown as {
  extractFromDocumentPipeline(doc: Document, url: string): Record<string, unknown>;
};
const REPORT_URL = 'https://heripo.app/basecamp?reportId=4038a7c8-2073-4b8e-b268-54b27d141cfe';
const PAPER_URL = 'https://heripo.app/basecamp?paperSearch=1&kciPaper=ART003324444';
const defaultPreset = BUILTIN_PAPER_PRESETS[0] as Template;

function load(name: string) {
  const html = fs.readFileSync(`tests/fixtures/paper/heripo-${name}.html`, 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('헤리포 보고서 상세', () => {
  const doc = load('report');
  const meta = legacy.extractFromDocumentPipeline(doc, REPORT_URL);
  it('citation_* 태그로 제목·기관·연도를 읽는다(og:title "heripo"·문서 제목 "베이스캠프 | heripo"는 쓰지 않는다)', () => {
    expect(meta).toMatchObject({
      titleMain: '부여 화지산 백제과원 및 둘레길조성사업부지 내 유적',
      authors: ['(재)백제문화재단'],
      publisher: '(재)백제문화재단',
      year: '2025',
      language: 'ko',
      source: 'unknown',
    });
    expect(JSON.stringify(meta)).not.toMatch(/베이스캠프|"heripo"/);
  });
  it('기본 파일명', () =>
    expect(renderPaperPresetText(meta, defaultPreset)).toBe(
      '(재)백제문화재단, 2025, 「부여 화지산 백제과원 및 둘레길조성사업부지 내 유적」, (재)백제문화재단',
    ));
  it('학술 페이지로 판정하고 헤리포 어댑터를 쓴다', () => {
    expect(isScholarlyPage(doc)).toBe(true);
    expect(findAdapter(REPORT_URL, doc)?.id).toBe('heripo');
  });
});

describe('헤리포 논문 상세(KCI 논문)', () => {
  const doc = load('paper');
  const meta = legacy.extractFromDocumentPipeline(doc, PAPER_URL);
  it('제목의 " - 부제 -"를 나누고 학술지·권·쪽을 읽는다. "KCI에서 논문 보기" 링크로 출처를 KCI라고 하지 않는다', () => {
    expect(meta).toMatchObject({
      titleMain: '백제 사비시기 왕실 헌향의례(獻香儀禮)에 관한 시론적 고찰',
      titleSub: '부여 능산리사지 출토 백제금동대향로를 중심으로',
      authors: ['이정은'],
      journalName: '불교미술사학',
      volume: '41',
      publisher: '불교미술사학회',
      year: '2026',
      pageFirst: '7',
      pageLast: '41',
      source: 'unknown',
    });
  });
  it('기본 파일명', () =>
    expect(renderPaperPresetText(meta, defaultPreset)).toBe(
      '이정은, 2026, 「백제 사비시기 왕실 헌향의례(獻香儀禮)에 관한 시론적 고찰: 부여 능산리사지 출토 백제금동대향로를 중심으로」, 『불교미술사학』 제41호, 불교미술사학회',
    ));
  it('학술 페이지로 판정하고 헤리포 어댑터를 쓴다', () => {
    expect(isScholarlyPage(doc)).toBe(true);
    expect(findAdapter(PAPER_URL, doc)?.id).toBe('heripo');
  });
});

// D14(2026-12-02 사용자 결정: 보고서 방식): citation_technical_report_*(Highwire 규격)가 있으면 자료 유형을 보고서로 표시한다.
// 헤리포만의 규칙이 아니다. 표시는 메타데이터의 documentType 'report'로 콘텐츠 → 백그라운드에 간다(파일명만 이것을 본다).
describe('보고서 표시(citation_technical_report_*)', () => {
  it('보고서 상세는 documentType이 report, 논문 상세는 표시가 없다', () => {
    expect(legacy.extractFromDocumentPipeline(load('report'), REPORT_URL).documentType).toBe('report');
    expect(legacy.extractFromDocumentPipeline(load('paper'), PAPER_URL).documentType).toBeUndefined();
  });
  it('citation_technical_report_institution을 읽는다(citation_publisher가 없으면 발행기관으로)', () => {
    const doc = new DOMParser().parseFromString(
      '<meta name="citation_title" content="T"><meta name="citation_technical_report_institution" content="기관">',
      'text/html',
    );
    expect(parseHighwireMetaTags(doc)).toMatchObject({ reportInstitution: '기관' });
    expect(legacy.extractFromDocumentPipeline(doc, 'https://heripo.app/basecamp?reportId=1')).toMatchObject({
      publisher: '기관',
      documentType: 'report',
    });
  });
  it('학위논문 표시가 함께 있으면 학위논문이 이긴다', () => {
    const doc = new DOMParser().parseFromString(
      '<meta name="citation_title" content="T"><meta name="citation_dissertation_institution" content="대학">' +
        '<meta name="citation_technical_report_institution" content="기관">',
      'text/html',
    );
    const meta = legacy.extractFromDocumentPipeline(doc, 'https://heripo.app/basecamp?reportId=1');
    expect(meta.documentType).toBeUndefined();
    expect(meta.thesisInstitution).toBe('대학');
  });
  it('보고서 유형의 BibItem은 표시로 돌아가고, 표시는 다른 출력(인용·내보내기)의 유형을 바꾸지 않는다', () => {
    expect(toPaperMetadata({ type: 'report', title: 'T', publisher: '기관' })).toMatchObject({
      documentType: 'report',
    });
    expect(fromPaperMetadata({ titleMain: 'T', publisher: '기관', documentType: 'report' } as never).type).toBe(
      'unknown',
    );
  });
});
