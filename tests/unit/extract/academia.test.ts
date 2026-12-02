// 4.10(PLAN.md 10.4): 아카데미아. 픽스처(tests/fixtures/paper/academia.html)는 실제 논문 화면의 모양(V13)을 따라 손으로 만든 것이다.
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
const html = fs.readFileSync('tests/fixtures/paper/academia.html', 'utf8');
const doc = () => new DOMParser().parseFromString(html, 'text/html');
const WORK = 'https://www.academia.edu/150000001/Graph_neural_networks_for_coastal_sediment_transport_modelling';

describe('아카데미아 등록', () => {
  it('academia.edu와 하위 도메인이 등록된 논문 사이트다', () => {
    expect(siteForHost('www.academia.edu')?.id).toBe('academia');
    expect(siteForHost('independent.academia.edu')?.id).toBe('academia');
    expect(isKnownAcademicSite(WORK)).toBe(true);
    expect(findAdapter(WORK)?.id).toBe('academia');
  });
});

describe('아카데미아 논문 화면', () => {
  it('제목 h1, 머리의 "연도, 학술지" 줄, Paper details의 DOI를 읽고, 올린 사람 이름은 저자로 읽지 않는다', () => {
    expect(legacy.extractFromDocumentPipeline(doc(), WORK)).toMatchObject({
      titleMain: 'Graph neural networks for coastal sediment transport modelling',
      journalName: 'Coastal Engineering Letters',
      year: '2025',
      doi: '10.5555/CEL.2025.0417',
      authors: [],
      language: 'en',
    });
  });

  it('비슷한 논문 칸의 연도·학술지·DOI를 섞지 않는다', () => {
    expect(JSON.stringify(legacy.extractFromDocumentPipeline(doc(), WORK))).not.toMatch(
      /Ocean Modelling|OM\.2021|2021/,
    );
  });
});

describe('www의 /<번호>/… 화면만 논문 화면이다', () => {
  it.each([
    [WORK, false],
    ['https://www.academia.edu/150000001', false],
    ['https://independent.academia.edu/MiraHalden', true],
    ['https://uci.academia.edu/SomePerson', true],
    ['https://www.academia.edu/search?q=x', true],
    ['https://www.academia.edu/', true],
    ['https://uci.academia.edu/150000001/x', true],
  ])('%s: 논문 화면 아님 %s', (url, outside) => {
    expect(isOutsideDetailPages(url)).toBe(outside);
    expect(legacy.isAcademicListPage(url)).toBe(outside);
  });

  it('프로필 화면에서는 같은 문서라도 서지를 짓지 않는다', () => {
    expect(legacy.extractFromDocumentPipeline(doc(), 'https://independent.academia.edu/MiraHalden').titleMain).toBe('');
  });
});

describe('첨부 링크(새 컨트롤 규칙 없이)', () => {
  it('기존 논문 클릭 판정이 /attachments/<번호>/download_file 링크("3.pdf")를 다운로드로 본다', () => {
    const reader = createPaperControlReader({
      normalizeSpaces: (value) =>
        String(value || '')
          .replace(/\s+/g, ' ')
          .trim(),
      filenameFromUrl: reportFilenameFromUrl,
    });
    expect(reader.isLikelyDownloadControl(doc().getElementById('academia-attachment') as never)).toBe(true);
  });
});
