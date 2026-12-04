// 4.3(PLAN.md 10.1): legacy extractFromDocument("정해진 순서로 덮어쓰기")와 추출 파이프라인(extractFromDocumentPipeline, 출처 순위 병합)을
// 모든 논문 픽스처에서 정리까지 마친 legacy 메타데이터 전체(모든 칸)로 견준다. 사이트 픽스처는 사이트 주소와 모르는 사이트 주소 두 번 돌린다.
// 달라지는 곳은 EXPECTED에 판정과 함께 적는다. 새로 달라지는 곳이 생기면 이 테스트가 실패한다.
// 4.14: legacy 함수를 지우며 그 결과를 tests/fixtures/legacy-extract-oracle.json에 얼려 두었다(지우기 직전 코드로 같은 픽스처·주소를 돌린 값).
// 픽스처를 더하면 그 경우는 얼린 값이 없어 이 테스트가 실패한다. 그때는 판정을 새로 적거나 골든으로만 지킨다.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractPaperMetadata } from '../../../src/core/extract/paper-document';
import oracle from '../../fixtures/legacy-extract-oracle.json';

type Meta = Record<string, unknown>;
const frozen = oracle as Record<string, Meta>;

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
};
const UNKNOWN_URL = 'https://journal.example.org/article/view/1';

const FIXTURE_DIRS = ['tests/fixtures/paper', 'tests/fixtures/standard', 'e2e/fixtures'];
const files = FIXTURE_DIRS.flatMap((dir) =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.html'))
    .map((name) => path.join(dir, name)),
);
const cases = files.flatMap((file) => {
  const site = path.basename(file, '.html').split('-')[0] as string;
  const urls = SITE_URLS[site] ? [SITE_URLS[site], UNKNOWN_URL] : [UNKNOWN_URL];
  return urls.map((url) => [file, url] as const);
});

/** 달라지는 픽스처(모르는 사이트 주소에서)와 판정 */
const EXPECTED: Record<string, { fields: string[]; verdict: string }> = {
  'tests/fixtures/paper/academia.html': {
    fields: ['year'],
    verdict:
      '4.10(모르는 사이트 주소에서): 새 쪽이 맞다. 영어 페이지라 본문의 첫 연도를 연도로 읽지 않는다(en-og-only와 같은 판정). 아카데미아 주소에서는 어댑터가 머리의 "연도, 학술지" 줄에서 읽는다(골든).',
  },
  'tests/fixtures/paper/researchgate.html': {
    fields: ['journalName', 'year'],
    verdict:
      '4.9(모르는 사이트 주소에서): 새 쪽이 맞다. 영어 페이지라 og:site_name("ResearchGate")을 학술지로, 본문의 첫 연도를 연도로 읽지 않는다(en-og-only와 같은 판정). 리서치게이트 주소에서는 어댑터가 화면 머리에서 읽는다(골든).',
  },
  'tests/fixtures/standard/jsonld-vs-meta.html': {
    fields: ['authors', 'titleMain', 'journalName'],
    verdict: '4.2 판정과 같다: 새 쪽이 맞다(JSON-LD > DC > OG. legacy는 og:site_name을 학술지로 썼다).',
  },
  'tests/fixtures/standard/coins-only.html': {
    fields: ['authors', 'titleMain', 'journalName', 'volume', 'year', 'pageFirst', 'pageLast', 'doi'],
    verdict: '새 출처(COinS, 페이지에 하나만 있을 때). legacy는 읽지 못했다.',
  },
  'tests/fixtures/standard/pages-label-vs-highwire.html': {
    fields: ['pageFirst', 'pageLast'],
    verdict:
      '새 쪽이 맞다. legacy 표 라벨은 쪽수만 앞 출처를 덮어썼다(다른 칸은 빈 칸만 채웠다). 10.1 순위대로 출판사가 넣은 citation_firstpage·lastpage가 이긴다.',
  },
  'tests/fixtures/standard/en-journal-article.html': {
    fields: ['authors', 'titleMain', 'titleSub', 'journalName', 'publisher'],
    verdict:
      '4.4: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). 대등제목 떼기가 "Energy = Mass: …"를 "Energy"로 잘랐고, 저자 칸 "Smith, John"을 쉼표로 나눠 세 명이 여섯 명이 됐고, 한글 없는 괄호 "(JAS)"·"(Amsterdam)"을 지웠다.',
  },
  'tests/fixtures/standard/en-long-title.html': {
    fields: ['authors'],
    verdict: '4.4: 새 쪽이 맞다. 저자 칸 "Ionescu, Andrei"를 쉼표로 나누지 않고 한 명("Andrei Ionescu")으로 읽는다.',
  },
  'tests/fixtures/standard/en-og-only.html': {
    fields: ['authors', 'journalName', 'year'],
    verdict:
      '4.4: 새 쪽이 맞다. 영어 페이지에서는 og:site_name(사이트 이름)을 학술지로, meta[name=author](편집부)를 저자로, 본문의 첫 연도(저작권 표시 1998)를 연도로 읽지 않는다.',
  },
  'tests/fixtures/standard/intl-big-publisher.html': {
    fields: ['authors'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다("Ferreira, Inês" → "Ferreira"·"Inês").',
  },
  'tests/fixtures/standard/intl-preprint.html': {
    fields: ['authors', 'journalName'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다. 학술지는 legacy가 og:site_name("arXiv.org", 사이트 이름)을 썼고 새 쪽은 비운다(프리프린트라 학술지가 없다).',
  },
  'tests/fixtures/standard/intl-repository-eprints.html': {
    fields: ['authors'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다("Lindqvist, E" → "Lindqvist"·"E").',
  },
  'tests/fixtures/standard/intl-repository-thesis.html': {
    fields: ['authors', 'publisher'],
    verdict:
      '4.11: 새 쪽이 맞다(영어 페이지라 한국어 규칙을 쓰지 않는다). legacy는 "성, 이름" 꼴 저자 칸을 쉼표로 나눠 한 사람을 둘로 셌다("Alvarez, Daniela M." → "Alvarez"·"Daniela M."). 발행기관은 4.11에서 읽게 된 수여 기관(citation_dissertation_institution)을 파이프라인이 학위논문의 발행기관으로 채운다(legacy 덮어쓰기 흐름은 그 칸을 publisher로 옮기지 않는다).',
  },
  'tests/fixtures/paper/heripo-report.html': {
    fields: ['reportInstitution', 'documentType'],
    verdict:
      'D14(사용자 결정): 새 쪽이 맞다. 파이프라인은 citation_technical_report_institution을 보고서 표시(documentType)와 발행기관으로 바꾼다. legacy 덮어쓰기 흐름(테스트 전용)은 파서의 칸(reportInstitution)을 그대로 남기고 표시를 만들지 않는다.',
  },
};

describe('논문 추출: 얼린 legacy extractFromDocument 결과와 파이프라인', () => {
  it.each(cases)('%s @ %s', (file, url) => {
    const html = fs.readFileSync(file, 'utf8');
    const doc = () => new DOMParser().parseFromString(html, 'text/html');
    const before = frozen[`${file} @ ${url}`];
    expect(before, '얼린 legacy 결과가 없다(새 픽스처)').toBeDefined();
    if (!before) return;
    const after = extractPaperMetadata(doc(), url);
    // 4.4: 파이프라인만 페이지 글의 언어(language)를 남긴다. 5.7: 영어 병기(titleEn·journalEn·authorsEn)도 새 칸이다.
    // legacy에는 없는 칸이라 견주지 않는다.
    const NEW_KEYS = ['language', 'titleEn', 'journalEn', 'authorsEn'];
    const differing = Object.keys({ ...before, ...after }).filter(
      (key) => !NEW_KEYS.includes(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key]),
    );
    expect(differing).toEqual(EXPECTED[file]?.fields ?? []);
  });

  it('얼린 결과에 지금 없는 경우를 남기지 않는다', () => {
    const keys = cases.map(([file, url]) => `${file} @ ${url}`);
    expect(Object.keys(frozen).sort()).toEqual(keys.sort());
  });

  it('달라지는 곳 목록에 없는 픽스처를 적지 않는다', () => {
    for (const file of Object.keys(EXPECTED)) expect(files).toContain(file);
  });
});
