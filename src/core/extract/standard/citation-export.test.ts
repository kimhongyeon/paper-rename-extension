import assert from 'node:assert/strict';
import { it } from 'vitest';
import {
  parseBibtex,
  parseCitationExport,
  parseRis,
  findCitationExportText,
  sliceBibtexEntry,
  stripLatex,
} from './citation-export';

it('BibTeX 값을 중첩 중괄호, 따옴표, 숫자 형태로 읽는다', () => {
  assert.deepEqual(
    parseBibtex(
      '@mastersthesis{x, title={유적 {조사} 연구}, author={Smith, Jane}, issue=2, year=2020, school="서울대학교"}',
    ),
    {
      titleMain: '유적 조사 연구',
      titleSub: '',
      authors: ['Jane Smith'],
      issue: '2',
      year: '2020',
      publisher: '서울대학교',
      thesisInstitution: '서울대학교',
      thesisDegree: '석사',
    },
  );
  assert.equal(parseBibtex('@article{x,title="닫히지 않은 제목').titleMain, '닫히지 않은 제목');
  assert.equal(parseBibtex('@article{x,year=2020').year, '2020');
  assert.deepEqual(parseBibtex('wrong'), {});
  assert.deepEqual(parseBibtex(null), {});
  assert.equal(stripLatex(String.raw`A \textbackslash{} B \& C`), 'A \\ B & C');
});

it('RIS를 직접 감지하고 영문 저자와 쪽 정보를 읽는다', () => {
  const ris = 'TY  - JOUR\nAU  - Smith, Jane\nTI  - Archaeological Survey\nSP  - p.12\nEP  - p.20\nPY  - 2020\nER  -';
  assert.deepEqual(parseCitationExport(ris), {
    authors: ['Jane Smith'],
    titleMain: 'Archaeological Survey',
    titleSub: '',
    pageFirst: '12',
    pageLast: '20',
    year: '2020',
  });
  assert.deepEqual(parseRis('invalid'), {});
  assert.deepEqual(parseRis(null), {});
});

it('RIS에 저자가 없으면 추가하지 않고 대체 제목과 발행일을 읽는다', () => {
  assert.deepEqual(parseRis('TY  - JOUR\nT1  - 유적 조사 연구\nDA  - 2021/05/01\nER  -'), {
    titleMain: '유적 조사 연구',
    titleSub: '',
    year: '2021',
  });
});

it('RIS 유형 행이 비어 있고 다른 유효 태그도 없으면 서지를 만들지 않는다', () => {
  assert.deepEqual(parseRis('TY  -\nincomplete export'), {});
});

it('BibTeX에 학교만 있고 학위 종류가 없으면 학교만 읽는다', () => {
  assert.deepEqual(parseBibtex('@misc{x, title={유적 조사}, school={서울대학교}}'), {
    titleMain: '유적 조사',
    titleSub: '',
    publisher: '서울대학교',
    thesisInstitution: '서울대학교',
  });
  assert.equal(stripLatex(null), '');
});

it('중복 필드는 첫 값을 유지하고 잘못된 쪽 값은 빈 값으로 둔다', () => {
  const bib = '@article{x,title={첫 제목},title={둘째 제목},author={홍길동},author={김철수}}';
  assert.equal(parseBibtex(bib).titleMain, '첫 제목');
  assert.deepEqual(parseBibtex(bib).authors, ['홍길동']);
  const ris = 'TY  - JOUR\nTI  - 첫 제목\nTI  - 둘째 제목\nA1  - Smith, Jane\nSP  - 미상\nEP  - 미상\nY1  - 2024';
  assert.deepEqual(parseRis(ris), {
    titleMain: '첫 제목',
    titleSub: '',
    authors: ['Jane Smith'],
    pageFirst: '',
    pageLast: '',
    year: '2024',
  });
});

it('선택자 하나가 실패해도 다른 내보내기 텍스트를 찾는다', () => {
  const doc = new DOMParser().parseFromString('<pre>TY  - JOUR\nTI  - Survey</pre>', 'text/html');
  const original = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = ((selector: string) => {
    if (selector === '#BibTex') throw new Error('unsupported selector');
    return original(selector);
  }) as typeof doc.querySelectorAll;
  assert.equal(findCitationExportText(doc), 'TY  - JOUR\nTI  - Survey');
});

it('선택자 결과가 비어 있어도 다음 선택자에서 인용 텍스트를 찾는다', () => {
  const doc = new DOMParser().parseFromString('<pre>TY  - JOUR\nTI  - Survey</pre>', 'text/html');
  const original = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = ((selector: string) =>
    selector === '#BibTex' ? null : original(selector)) as typeof doc.querySelectorAll;
  assert.equal(findCitationExportText(doc), 'TY  - JOUR\nTI  - Survey');
});

it('페이지에서 내보내기 텍스트를 찾아 크기와 개수 상한을 적용한다', () => {
  const doc = new DOMParser().parseFromString('<textarea></textarea><pre>TY  - JOUR\nTI  - Survey</pre>', 'text/html');
  assert.equal(findCitationExportText(doc), 'TY  - JOUR\nTI  - Survey');
  const large = new DOMParser().parseFromString('<textarea>' + 'x'.repeat(20001) + '</textarea>', 'text/html');
  assert.equal(findCitationExportText(large), '');
  const many = new DOMParser().parseFromString(
    '<textarea></textarea>'.repeat(42) + '<pre>@article{x}</pre>',
    'text/html',
  );
  assert.equal(findCitationExportText(many), '');
});

it('중첩된 BibTeX 엔트리만 잘라내고 닫히지 않은 항목은 버린다', () => {
  assert.equal(sliceBibtexEntry('앞 @article{x,title={유적}} 뒤', 2), '@article{x,title={유적}}');
  assert.equal(sliceBibtexEntry('@article{x,title={유적}', 0), '');
  assert.equal(sliceBibtexEntry('no braces', 0), '');
});

it('parseBibtex reads a Korean journal entry', () => {
  const bib = [
    '@article{kci2025,',
    '  author = {김영희 and 박철수},',
    '  title = {{근대 문학의 매체성과 독자: 잡지 문화를 중심으로}},',
    '  journal = {한국문학연구},',
    '  publisher = {한국문학회},',
    '  volume = {42},',
    '  number = {3},',
    '  pages = {15--42},',
    '  year = {2025},',
    '  doi = {10.1234/abcd.2025}',
    '}',
  ].join('\n');
  const meta = parseBibtex(bib);

  assert.deepEqual(meta.authors, ['김영희', '박철수']);
  assert.equal(meta.titleMain, '근대 문학의 매체성과 독자');
  assert.equal(meta.titleSub, '잡지 문화를 중심으로');
  assert.equal(meta.journalName, '한국문학연구');
  assert.equal(meta.publisher, '한국문학회');
  assert.equal(meta.volume, '42');
  assert.equal(meta.issue, '3');
  assert.equal(meta.pageFirst, '15');
  assert.equal(meta.pageLast, '42');
  assert.equal(meta.year, '2025');
  assert.equal(meta.doi, '10.1234/abcd.2025');
});

it('parseBibtex handles nested braces, quotes and thesis entries', () => {
  const nested = '@article{x, title = {제목 {안쪽} 중괄호}, year = "2024", volume = 7}';
  const meta = parseBibtex(nested);
  assert.equal(meta.titleMain, '제목 안쪽 중괄호');
  assert.equal(meta.year, '2024');
  assert.equal(meta.volume, '7');

  const thesis = '@phdthesis{y, author = {홍길동}, title = {학위논문}, school = {서울시립대학교}, year = {2026}}';
  const thesisMeta = parseBibtex(thesis);
  assert.equal(thesisMeta.thesisInstitution, '서울시립대학교');
  assert.equal(thesisMeta.thesisDegree, '박사');
  assert.equal(thesisMeta.publisher, '서울시립대학교');
});

it('학위논문의 학교가 institution에 있으면 학위와 발행기관으로 읽고 없으면 지어내지 않는다', () => {
  const withInstitution = parseBibtex('@phdthesis{x,title={고고학 연구},institution={가상대학교}}');
  assert.equal(withInstitution.thesisDegree, '박사');
  assert.equal(withInstitution.thesisInstitution, '가상대학교');
  assert.equal(withInstitution.publisher, '가상대학교');
  const withoutInstitution = parseBibtex('@mastersthesis{x,title={유적 연구}}');
  assert.equal(withoutInstitution.thesisDegree, '석사');
  assert.equal(withoutInstitution.thesisInstitution, '');
  assert.equal(withoutInstitution.publisher, undefined);
});

it('LaTeX 명령을 정리하면서 문자 그대로 이스케이프된 특수문자를 보존한다', () => {
  assert.equal(stripLatex(String.raw`\emph{A} \{B\} \_ \% \textasciitilde{} \textasciicircum{}`), 'A {B} _ % ~ ^');
});

it('parseBibtex flips western name order but leaves Korean names alone', () => {
  const western = parseBibtex('@article{x, author = {Smith, Jane and Doe, John}}');
  assert.deepEqual(western.authors, ['Jane Smith', 'John Doe']);

  const korean = parseBibtex('@article{x, author = {김영희 and 박철수}}');
  assert.deepEqual(korean.authors, ['김영희', '박철수']);
});

it('parseRis reads a journal record', () => {
  const ris = [
    'TY  - JOUR',
    'AU  - 김영희',
    'AU  - 박철수',
    'TI  - 근대 문학의 매체성과 독자',
    'T2  - 한국문학연구',
    'PB  - 한국문학회',
    'VL  - 42',
    'IS  - 3',
    'SP  - 15',
    'EP  - 42',
    'PY  - 2025',
    'DO  - https://doi.org/10.1234/abcd',
    'ER  - ',
  ].join('\n');
  const meta = parseRis(ris);

  assert.deepEqual(meta.authors, ['김영희', '박철수']);
  assert.equal(meta.titleMain, '근대 문학의 매체성과 독자');
  assert.equal(meta.journalName, '한국문학연구');
  assert.equal(meta.volume, '42');
  assert.equal(meta.pageLast, '42');
  assert.equal(meta.year, '2025');
  assert.equal(meta.doi, '10.1234/abcd');
});

it('parseCitationExport ignores text that is neither BibTeX nor RIS', () => {
  assert.deepEqual(parseCitationExport('그냥 본문입니다'), {});
  assert.deepEqual(parseCitationExport(''), {});
  assert.ok(parseCitationExport('@article{x, year = {2020}}').year === '2020');
});
