// 4.11(PLAN.md 10.4): 해외 출판사·리포지터리 화면(등록하지 않은 사이트)에서 범용 추출기가 내는 서지와 영어 파일명.
// 픽스처(tests/fixtures/standard/intl-*.html)는 2026-12-02에 본 실제 화면의 태그 모양을 따라 손으로 만든 것이다(V30).
// 등록하지 않은 사이트라 사용자가 허용해야 돌고, 다운로드 이름을 바꾸려면 학술 페이지 판정(isScholarlyPage)이 참이어야 한다.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractPaperMetadata } from '../../../src/core/extract/paper-document';
import { isScholarlyPage } from '../../../src/core/extract/scholarly';
import { BUILTIN_PAPER_PRESETS } from '../../../src/core/format/presets';
import { renderPaperPresetText } from '../../../src/core/format/render';
import type { Template } from '../../../src/core/format/template';

const URL = 'https://journal.example.org/article/view/1';
const englishPreset: Template = { ...(BUILTIN_PAPER_PRESETS[0] as Template), locale: 'en' };

function load(name: string) {
  const html = fs.readFileSync(`tests/fixtures/standard/intl-${name}.html`, 'utf8');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return { doc, meta: extractPaperMetadata(doc, URL) };
}

describe('대형 출판사(dc·prism·citation·JSON-LD가 함께 있는 화면)', () => {
  const { doc, meta } = load('big-publisher');
  it('"성, 이름" 저자를 이름 순서로 돌리고, 소속(citation_author_institution)·참고문헌의 DOI를 섞지 않는다', () => {
    expect(meta).toMatchObject({
      authors: ['Inês Ferreira', 'Tomas Žídek', "Ciara M. O'Brien"],
      titleMain: 'Isotopic tracing of Bronze Age tin trade routes across the Iberian Atlantic',
      journalName: 'Nature',
      volume: '631',
      issue: '8020',
      year: '2024',
      pageFirst: '412',
      pageLast: '419',
      doi: '10.1038/s41586-024-07501-x',
      language: 'en',
    });
    expect(JSON.stringify(meta)).not.toMatch(/University|Institute|School|10\.1016/);
  });
  it('학술 페이지로 판정한다', () => expect(isScholarlyPage(doc)).toBe(true));
});

describe('오픈 액세스 학술지(PLOS 꼴)', () => {
  const { doc, meta } = load('oa-journal');
  it('문자 참조 따옴표·논문 번호 첫 쪽·"Mar 14, 2024" 날짜를 읽고, 소속을 저자로 읽지 않는다', () => {
    expect(meta).toMatchObject({
      authors: ['Linh T. Nguyen', 'Samuel R. Okafor', 'Hannah Vogt'],
      titleMain: '“The river remembers”',
      titleSub: 'Oral histories of flood management in the Mekong delta',
      journalName: 'PLOS ONE',
      volume: '19',
      issue: '3',
      year: '2024',
      pageFirst: 'e0301234',
      doi: '10.1371/journal.pone.0301234',
    });
    expect(JSON.stringify(meta.authors)).not.toMatch(/University|Faculty|Centre/);
  });
  it('og:site_name("PLOS")을 학술지로 쓰지 않는다', () => expect(meta.journalName).toBe('PLOS ONE'));
  it('학술 페이지로 판정한다', () => expect(isScholarlyPage(doc)).toBe(true));
});

describe('프리프린트 서버(arXiv 꼴)', () => {
  const { doc, meta } = load('preprint');
  it('단체 저자를 그대로 두고, 학술지 없이 연도와 본문 링크의 DOI를 읽는다', () => {
    expect(meta).toMatchObject({
      authors: ['Open Heritage Lab', 'Marta Rossi', 'Piotr J. Kowalczyk', 'Yara Haddad'],
      titleMain: 'Learning to date pottery sherds from photographs',
      journalName: '',
      year: '2024',
      doi: '10.48550/arXiv.2405.01234',
      language: 'en',
    });
  });
  it('문서 제목의 "[번호]"를 제목에 넣지 않는다', () => expect(String(meta.titleMain)).not.toMatch(/2405/));
  it('영어 파일명', () =>
    expect(renderPaperPresetText(meta, englishPreset)).toBe(
      'Open Heritage Lab & Marta Rossi & Piotr J. Kowalczyk & Yara Haddad, 2024, “Learning to date pottery sherds from photographs”',
    ));
  it('학술 페이지로 판정한다', () => expect(isScholarlyPage(doc)).toBe(true));
});

describe('기관 리포지터리(EPrints 꼴, DC.*만)', () => {
  const { doc, meta } = load('repository-eprints');
  it('EPrints 학술지 논문의 발행지와 권호를 읽되 프리프린트에는 적용하지 않는다', () => {
    const sample = doc.cloneNode(true) as Document;
    for (const [field, content] of Object.entries({
      type: 'article',
      publication: 'The Review of Symbolic Logic',
      volume: '152',
      number: '12',
    })) {
      const meta = sample.createElement('meta');
      meta.name = 'eprints.' + field;
      meta.content = content;
      sample.head.append(meta);
    }
    expect(extractPaperMetadata(sample, URL)).toMatchObject({
      journalName: 'The Review of Symbolic Logic',
      volume: '152',
      issue: '12',
    });
    sample.querySelector('meta[name="eprints.type"]')!.setAttribute('content', 'preprint');
    expect(extractPaperMetadata(sample, URL).journalName).toBe('');
  });
  it('DC.relation이 주소면 학술지로 읽지 않는다(파일명에 주소가 들어가지 않는다)', () => {
    expect(meta).toMatchObject({
      authors: ['E Lindqvist', 'TJ Barrow'],
      titleMain: 'Coastal Shell Middens of the North Sea',
      titleSub: 'A Survey',
      journalName: '',
      publisher: 'Oxbow Books',
      year: '2023',
    });
    expect(renderPaperPresetText(meta, englishPreset)).not.toMatch(/https?:|\//);
  });
  it('학술 페이지로 판정한다', () => expect(isScholarlyPage(doc)).toBe(true));
});

describe('기관 리포지터리 학위논문(DSpace 꼴)', () => {
  const { doc, meta } = load('repository-thesis');
  it('citation_dissertation_institution을 수여 기관으로 읽어 학위논문으로 본다', () => {
    expect(meta).toMatchObject({
      authors: ['Daniela M. Alvarez'],
      titleMain: 'Ceramic Exchange Networks',
      titleSub: 'a Petrographic Study of Late Classic Maya Polychromes',
      thesisInstitution: 'Massachusetts Institute of Technology',
      year: '2023',
      journalName: '',
    });
  });
  it('영어 파일명에 수여 기관이 들어가고 한국어 학위 문구("학위논문")는 들어가지 않는다', () => {
    const name = renderPaperPresetText(meta, englishPreset);
    expect(name).toContain('Massachusetts Institute of Technology');
    expect(name).not.toMatch(/학위|논문/);
  });
  it('학술 페이지로 판정한다', () => expect(isScholarlyPage(doc)).toBe(true));
});
