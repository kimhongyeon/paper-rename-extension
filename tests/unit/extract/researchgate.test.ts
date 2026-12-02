// 4.9(PLAN.md 10.4): 리서치게이트. 픽스처(tests/fixtures/paper/researchgate.html)는 실제 상세 화면의 모양(V12)을 따라 손으로 만든 것이다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as metadata from '../../../src/legacy/paper/metadata';
import { findAdapter, isOutsideDetailPages } from '../../../src/core/sites/adapter-match';
import { isKnownAcademicSite } from '../../../src/core/sites/site-policy';
import { siteForHost } from '../../../src/core/sites/registry';
import { createPaperControlReader } from '../../../src/core/capture/paper-capture';
import { reportFilenameFromUrl } from '../../../src/core/format/file-name-parts';

const legacy = metadata as unknown as {
  extractFromDocumentPipeline(doc: Document, url: string): Record<string, unknown>;
  isAcademicListPage(url: string, source?: string): boolean;
};
const html = fs.readFileSync('tests/fixtures/paper/researchgate.html', 'utf8');
const doc = () => new DOMParser().parseFromString(html, 'text/html');
const DETAIL =
  'https://www.researchgate.net/publication/390000001_Graph_neural_networks_for_coastal_sediment_transport_modelling';

describe('리서치게이트 등록', () => {
  it('researchgate.net과 하위 도메인이 등록된 논문 사이트다', () => {
    expect(siteForHost('www.researchgate.net')?.id).toBe('researchgate');
    expect(isKnownAcademicSite(DETAIL)).toBe(true);
    expect(findAdapter(DETAIL)?.id).toBe('researchgate');
  });
});

describe('리서치게이트 상세 화면', () => {
  it('제목("(PDF)" 뗌)·학술지·연도·DOI(추적 쿼리 없이)를 화면 머리에서 읽고, 저자는 읽지 않는다(Crossref에 맡긴다)', () => {
    const meta = legacy.extractFromDocumentPipeline(doc(), DETAIL);
    expect(meta).toMatchObject({
      titleMain: 'Graph neural networks for coastal sediment transport modelling',
      journalName: 'Coastal Engineering Letters',
      year: '2025',
      doi: '10.5555/cel.2025.0417',
      authors: [],
      language: 'en',
    });
  });

  it('비슷한 논문 칸의 학술지·저자를 섞지 않는다', () => {
    const meta = legacy.extractFromDocumentPipeline(doc(), DETAIL);
    expect(JSON.stringify(meta)).not.toMatch(/Ocean Modelling|Anna Berg|Wave driven/);
  });
});

describe('상세 화면만 논문 화면이다', () => {
  it.each([
    [DETAIL, false],
    [`${DETAIL}/citations`, false],
    ['https://www.researchgate.net/profile/Mira-Halden', true],
    ['https://www.researchgate.net/search/publication?q=x', true],
    ['https://www.researchgate.net/journal/Coastal-Engineering-Letters-1234-5678', true],
    ['https://www.researchgate.net/', true],
  ])('%s: 상세 아님 %s', (url, outside) => {
    expect(isOutsideDetailPages(url)).toBe(outside);
    expect(legacy.isAcademicListPage(url)).toBe(outside);
  });

  it('상세 아닌 화면에서는 페이지 서지를 짓지 않는다(같은 문서라도)', () => {
    const meta = legacy.extractFromDocumentPipeline(doc(), 'https://www.researchgate.net/profile/Mira-Halden');
    expect(meta.titleMain).toBe('');
    expect(meta.journalName).toBe('');
  });
});

describe('Download 링크(새 컨트롤 규칙 없이)', () => {
  it('기존 논문 클릭 판정이 "?origin=…"이 붙은 .pdf 링크를 다운로드로 본다', () => {
    const reader = createPaperControlReader({
      normalizeSpaces: (value) =>
        String(value || '')
          .replace(/\s+/g, ' ')
          .trim(),
      filenameFromUrl: reportFilenameFromUrl,
    });
    const page = doc();
    for (const id of ['rg-main-download', 'rg-other-download'])
      expect(reader.isLikelyDownloadControl(page.getElementById(id) as never), id).toBe(true);
  });
});
