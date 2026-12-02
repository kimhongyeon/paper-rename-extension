// 논문 추출 골든 결과(PLAN.md 10.2, 4.4 시작 전에 처음 저장했다). 모든 논문 픽스처 × 주소(사이트 주소, 모르는 사이트 주소)에서
// 런타임 경로(extractFromDocumentPipeline)가 내는 정리된 메타데이터 전체와, 그것으로 그린 파일명·인용문을 견준다.
// paper-parity는 legacy와 새 경로를 견주므로 두 쪽이 함께 쓰는 글자 규칙(ko-text)의 변화를 보지 못한다. 이 테스트는 본다.
// 결과가 바뀌면 실패한다. 의도한 변화면 판정을 PLAN.md에 적고 `vitest -u`로 다시 저장한다.
// 4.4에서 바뀐 것: en 프리셋 파일명(출력 로케일), language 칸, 영어 픽스처 세 개(추출 글자 규칙, 제목 길이 상한). 한국어 픽스처는 그대로다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_PAPER_PRESETS } from '../../../src/core/format/presets';
import { renderPaperPresetCitation, renderPaperPresetText } from '../../../src/core/format/render';
import type { Template } from '../../../src/core/format/template';
import * as metadata from '../../../src/legacy/paper/metadata';

type Meta = Record<string, unknown>;
const legacy = metadata as unknown as { extractFromDocumentPipeline(doc: Document, url: string): Meta };

const SITE_URLS: Record<string, string> = {
  riss: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=abc',
  kci: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART00001',
  kiss: 'https://kiss.kstudy.com/Detail/Ar?key=3912345',
  dbpia: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE11111111',
  earticle: 'https://www.earticle.net/Article/A412345',
  scholar: 'https://scholar.kyobobook.co.kr/article/detail/4010012345',
  koreascience: 'https://www.koreascience.kr/article/JAKO202412345678.page',
  scienceon: 'https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO202412345678',
  krm: 'https://www.krm.or.kr/krmts/search/detailview/research.html?dbGubun=SD&m201_id=10012345',
  nanet: 'https://dl.nanet.go.kr/detail/KDMT1202112345',
  nl: 'https://www.nl.go.kr/NL/contents/search.do?resultType=detail&cn=KINX2021123',
  seoul: 'https://history.seoul.go.kr/archive/bbsctt/view.do?bbscttSn=2212200487',
  dcollection: 'https://scholar.dcollection.net/srch/srchDetail/200000611177',
  researchgate:
    'https://www.researchgate.net/publication/390000001_Graph_neural_networks_for_coastal_sediment_transport_modelling',
  academia: 'https://www.academia.edu/150000001/Graph_neural_networks_for_coastal_sediment_transport_modelling',
  heripo: 'https://heripo.app/basecamp?reportId=4038a7c8-2073-4b8e-b268-54b27d141cfe',
};
const UNKNOWN_URL = 'https://journal.example.org/article/view/1';

const FIXTURE_DIRS = ['tests/fixtures/paper', 'tests/fixtures/standard', 'e2e/fixtures'];
const files = FIXTURE_DIRS.flatMap((dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.html'))
    .sort()
    .map((name) => path.join(dir, name)),
);

const defaultPreset = BUILTIN_PAPER_PRESETS[0] as Template;
const englishPreset: Template = { ...defaultPreset, locale: 'en' };

function sortKeys(value: Meta): Meta {
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]]),
  );
}

function snapshot(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const file of files) {
    const site = path.basename(file, '.html').split('-')[0] as string;
    const urls = SITE_URLS[site] ? [SITE_URLS[site], UNKNOWN_URL] : [UNKNOWN_URL];
    const html = fs.readFileSync(file, 'utf8');
    for (const url of urls) {
      const meta = legacy.extractFromDocumentPipeline(new DOMParser().parseFromString(html, 'text/html'), url);
      out[`${file} @ ${url === UNKNOWN_URL ? 'unknown' : site}`] = {
        metadata: sortKeys(meta),
        filename: Object.fromEntries(
          BUILTIN_PAPER_PRESETS.map((preset) => [preset.id, renderPaperPresetText(meta, preset)]),
        ),
        citation: renderPaperPresetCitation(meta, defaultPreset),
        filenameEn: renderPaperPresetText(meta, englishPreset),
        citationEn: renderPaperPresetCitation(meta, englishPreset),
      };
    }
  }
  return out;
}

describe('논문 추출 골든 결과', () => {
  it('모든 픽스처 × 주소의 메타데이터·파일명·인용문이 저장한 결과와 같다', async () => {
    await expect(`${JSON.stringify(snapshot(), null, 2)}\n`).toMatchFileSnapshot('./golden/paper-pipeline.json');
  });
});
