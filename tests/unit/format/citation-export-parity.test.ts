// 3.4(PLAN.md 9.2): 인용문·BibTeX·RIS를 새 엔진·모델로 만든다. 전환 전에 legacy와 같음을 확인한 결과(같은 표본)를
// 스냅숏으로 고정한다. 보고서 인용문은 legacy 식을 테스트 안에 옮겨 비교한다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderPaperBibtex, renderPaperRis } from '../../../src/core/format/paper-export';
import { renderReportCitation } from '../../../src/core/format/render';
import { renderFullCitation } from '../../helpers/legacy-paper-citation';
import * as metadata from '../../../src/legacy/paper/metadata';

type Meta = Record<string, unknown>;
const legacyMetadata = metadata as unknown as {
  extractFromDocumentPipeline(doc: Document, url: string): Meta;
};
const extract = (html: string, url: string) =>
  legacyMetadata.extractFromDocumentPipeline(new DOMParser().parseFromString(html, 'text/html'), url);
const fixture = (name: string, url: string) => extract(fs.readFileSync(`e2e/fixtures/${name}.html`, 'utf8'), url);
const thesis = (degree: string) =>
  extract(
    `<html><head><title>학위논문 제목</title></head><body><section id="thesisInfoDiv"><h3 class="title">학위논문 제목</h3><ul>
     <li><span class="strong">저자</span> 홍길동</li>
     <li><span class="strong">학위논문사항</span> 한국대학교 일반대학원, 고고학과, ${degree}, 2025</li>
     <li><span class="strong">발행년도</span> 2025</li></ul></section></body></html>`,
    'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09',
  );

const samples: Array<[string, Meta]> = [
  ['RISS 부제', fixture('riss', 'https://www.riss.kr/search/detail/DetailView.do?control_no=A')],
  ['KCI', fixture('kci', 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?x=1')],
  ['dCollection 공저', fixture('dcollection', 'https://scholar.dcollection.net/srch/srchDetail/200000611177')],
  ['석사', thesis('국내석사')],
  ['박사', thesis('국내박사')],
  [
    '특수 문자·DOI·다인 공저',
    {
      authors: ['이차원', 'Lee ChaWon', 'Smith_J', '박영희', '최민수', '정다은', '한지민'],
      titleMain: 'C++ & 100% {중괄호} \\path_x #1',
      titleSub: '부제',
      journalName: 'R&D 연구',
      volume: '7',
      issue: '2',
      year: '2020',
      publisher: '학회 #2',
      pageFirst: '1',
      pageLast: '9',
      doi: '10.1000/x_{y}',
      pageUrl: 'https://x.example/a_b?c={d}',
    },
  ],
  ['권만', { authors: ['김영희'], titleMain: '제목', journalName: '학보', volume: '12', year: '2019' }],
];

describe('paper citation', () => {
  const settingsList = [
    {},
    { thesisDeptMode: 'plain' },
    { titleBracketMode: 'none', journalBracketMode: 'angle', thesisTitleBracketMode: 'single' },
  ];
  for (const settings of settingsList) {
    for (const [label, meta] of samples) {
      it(`${JSON.stringify(settings)} / ${label}`, () => {
        // 3.4 전환 전에 legacy와 같음을 확인했다. 전환 뒤에는 그 결과를 스냅숏으로 고정한다.
        // 3.12: legacy 설정 → 마이그레이션과 같은 변환 → 프리셋의 인용문(같은 스냅숏).
        expect(renderFullCitation(meta, settings)).toMatchSnapshot();
      });
    }
  }
});

describe('BibTeX·RIS', () => {
  for (const [label, meta] of samples) {
    it(`BibTeX / ${label}`, () => expect(renderPaperBibtex(meta)).toMatchSnapshot());
    it(`RIS / ${label}`, () => expect(renderPaperRis(meta)).toMatchSnapshot());
  }
});

describe('report citation', () => {
  // legacy options.formatCitation(값 정리는 팝업이 먼저 한다)
  const legacy = (meta: Meta) =>
    [meta.agency, meta.year, meta.reportTitle ? `『${meta.reportTitle}』` : '']
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(', ');
  const reports: Meta[] = [
    { agency: '전북문화재연구원', year: '2009', reportTitle: '정읍 고부구읍성' },
    { year: '2021', reportTitle: '경주 월성 발굴조사 보고서' },
    { agency: '기관', reportTitle: '제목만' },
    { agency: '기관만' },
  ];
  for (const meta of reports) {
    it(JSON.stringify(meta), () => expect(renderReportCitation(meta)).toBe(legacy(meta)));
  }
});
