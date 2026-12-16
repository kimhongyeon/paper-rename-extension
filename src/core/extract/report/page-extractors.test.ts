import { expect, it, vi } from 'vitest';
import {
  chooseEminwonDownloadTargetIndexes,
  deriveReportTitleFromUploadedFiles,
  extractAgencyFromText,
  extractEminwonContextFromDocument,
  extractEminwonContextsFromDocument,
  extractFilenameFromUrl,
  extractReportTitleFromDocument,
  extractTableFactsFromDocument,
  inferSequenceNumberForDownload,
  isDownloadControl,
  reportAgency,
  stripTags,
} from './page-extractors';

const documentOf = (html: string) => new DOMParser().parseFromString(html, 'text/html');

it('기관명 뒤 설명은 제외하고 안내 문구나 지나치게 긴 값은 기관으로 쓰지 않는다', () => {
  expect(extractAgencyFromText('발행기관: 국립경주문화유산연구소 발행연도: 2024')).toBe('국립경주문화유산연구소');
  expect(extractAgencyFromText('발행기관: 국가유산 협업포털 직접 입력')).toBe('');
  expect(extractAgencyFromText(`발행기관: ${'가'.repeat(81)}`)).toBe('');
});

it('빈 HTML은 빈 글로 처리하고 스크립트와 스타일을 추출하지 않는다', () => {
  expect(stripTags(null)).toBe('');
  expect(stripTags('<p>보고서 제목</p><script>잘못된 제목</script><style>.hidden {}</style>')).toBe('보고서 제목');
});

it('주소가 없는 문서의 다운로드 판정은 현재 호스트를 쓰고, 그것도 없으면 안전하게 건너뛴다', () => {
  const doc = documentOf('<a href="#">선택된 자료 다운로드</a>');
  Object.defineProperty(doc, 'location', { configurable: true, value: null });
  const control = doc.querySelector('a')!;
  try {
    vi.stubGlobal('location', { hostname: 'www.cihc.or.kr' });
    expect(isDownloadControl(control)).toBe(true);
    vi.stubGlobal('location', undefined);
    expect(isDownloadControl(control)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('보고서 표와 정의 목록에서 정보를 읽고 날짜의 연도를 보완한다', () => {
  const doc = documentOf(
    '<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr><tr><th>무관한 항목</th><td>값</td></tr></table><dl><dt>발행일</dt><dd>2024-03-01</dd></dl>',
  );
  expect(extractTableFactsFromDocument(doc)).toMatchObject({
    reportTitle: '왕궁리 발굴조사 보고서',
    submittedDate: '2024-03-01',
    year: '2024',
  });
  expect(extractTableFactsFromDocument(doc, 'www.heritage.go.kr')).toMatchObject({
    reportTitle: '왕궁리 발굴조사 보고서',
    year: '2024',
  });
  expect(extractTableFactsFromDocument(null)).toEqual({});
  expect(extractReportTitleFromDocument(doc)).toBe('왕궁리 발굴조사 보고서');
});

it('부모 요소가 없는 표 제목은 값이 없는 항목으로 건너뛴다', () => {
  const doc = new DOMParser().parseFromString('<th>보고서명</th>', 'application/xml');
  expect(extractTableFactsFromDocument(doc, 'www.heritage.go.kr')).toEqual({});
});

it('목록형 상세 정보는 값이 있는 첫 항목을 쓰고 잘못된 항목은 건너뛴다', () => {
  const doc = documentOf(
    `<div class="infos"><ul>
      <li><strong>보고서명</strong></li><li><p>라벨 없음</p></li>
      <li><strong>보고서명</strong><p>정확한 보고서 제목</p></li>
      <li><strong>보고서명</strong><p>중복 제목</p></li>
      <li><strong>발행일</strong><p>날짜 미상</p></li>
    </ul></div>`,
  );
  expect(extractTableFactsFromDocument(doc)).toMatchObject({
    reportTitle: '정확한 보고서 제목',
    submittedDate: '날짜 미상',
    year: '',
  });
});

it('발행일에 연도가 없으면 만들어 내지 않고 명시된 발행연도는 그대로 둔다', () => {
  const withoutYear = documentOf('<dl><dt>발행일</dt><dd>날짜 미상</dd></dl>');
  expect(extractTableFactsFromDocument(withoutYear)).toMatchObject({ submittedDate: '날짜 미상', year: '' });
  const withYear = documentOf('<dl><dt>발행일</dt><dd>2024-03-01</dd><dt>발행연도</dt><dd>2023</dd></dl>');
  expect(extractTableFactsFromDocument(withYear)).toMatchObject({ submittedDate: '2024-03-01', year: '2023' });
});

it('너무 긴 목록형 메타데이터는 저장하지 않고 뒤의 유효한 값을 쓴다', () => {
  const doc = documentOf(
    `<div class="infos"><ul><li><strong>발행기관</strong><p>${'가'.repeat(201)}</p></li><li><strong>발행기관</strong><p>국립문화유산연구원</p></li></ul></div>`,
  );
  expect(extractTableFactsFromDocument(doc)).toMatchObject({ agency: '국립문화유산연구원' });
});

it('첨부 주소가 없으면 빈 이름을 쓰고 인코딩된 이름은 읽는다', () => {
  expect(extractFilenameFromUrl(null)).toBe('');
  expect(extractFilenameFromUrl('https://example.org/%ED%95%9C%EA%B8%80.pdf')).toBe('한글.pdf');
});

it('보고서 제목에서 AI 버튼을 제외하고 페이지 제목에서 사이트명을 제거한다', () => {
  const doc = documentOf(
    '<main><h1>왕궁리 발굴조사 보고서 <button class="btn-ai-report">AI 발간자료</button></h1></main>',
  );
  expect(extractReportTitleFromDocument(doc)).toBe('왕궁리 발굴조사 보고서');
  const fallback = documentOf('<title>백제 유적 보고서 | 국가유산포털</title><main></main>');
  expect(extractReportTitleFromDocument(fallback)).toBe('백제 유적 보고서');
  const emptyMeta = documentOf('<meta property="og:title" content=""><title>백제 유적 보고서</title>');
  expect(extractReportTitleFromDocument(emptyMeta)).toBe('백제 유적 보고서');
  expect(extractReportTitleFromDocument(null)).toBe('');
});

it('첨부 제목의 공통 부분으로 보고서명을 만들고 단일 파일 번호는 붙이지 않는다', () => {
  const files = [{ fileTitle: '왕궁리 발굴조사 보고서 1권.pdf' }, { fileTitle: '왕궁리 발굴조사 보고서 2권.pdf' }];
  expect(deriveReportTitleFromUploadedFiles(files)).toBe('왕궁리 발굴조사 보고서');
  expect(deriveReportTitleFromUploadedFiles([])).toBe('');
  const doc = documentOf('<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr></table>');
  expect(extractEminwonContextsFromDocument(doc)).toMatchObject([
    { reportTitle: '왕궁리 발굴조사 보고서', sequenceNumber: '' },
  ]);
  expect(extractEminwonContextsFromDocument(documentOf('<main></main>'))).toEqual([]);
});

it('공통 제목이 있는 첨부는 공통 부분을 쓰고 없으면 첫 제목을 유지한다', () => {
  expect(
    deriveReportTitleFromUploadedFiles([
      { fileTitle: '왕궁리 발굴조사 본문.pdf' },
      { fileTitle: '왕궁리 발굴조사 도판.pdf' },
    ]),
  ).toBe('왕궁리 발굴조사');
  expect(deriveReportTitleFromUploadedFiles([{ fileTitle: '서산 조사.pdf' }, { fileTitle: '부여 조사.pdf' }])).toBe(
    '서산 조사',
  );
});

it('빈 첨부 제목은 보고서 제목 후보에서 빼고 남은 제목을 사용한다', () => {
  expect(
    deriveReportTitleFromUploadedFiles([
      { fileTitle: '' },
      { fileTitle: '  ' },
      { fileTitle: '왕궁리 발굴조사 보고서 1권.pdf' },
    ]),
  ).toBe('왕궁리 발굴조사 보고서');
});

it('첨부명에 범위 밖 문자 참조가 있어도 나머지 보고서 정보를 추출한다', () => {
  const doc = documentOf(`<script>RAONKUPLOAD.AddUploadedFile('1', "왕궁리 조사 &#1114112;.pdf", "id", "1")</script>`);
  expect(extractEminwonContextsFromDocument(doc)).toMatchObject([
    { reportTitle: '왕궁리 조사 &#1114112;', fileTitle: '왕궁리 조사 &#1114112;.pdf' },
  ]);
});

it('접근할 수 없는 보고서 문서는 빈 결과로 처리한다', () => {
  expect(extractEminwonContextFromDocument(null)).toBeNull();
  expect(extractEminwonContextFromDocument(undefined)).toBeNull();
  expect(extractEminwonContextsFromDocument(null)).toEqual([]);
  expect(extractEminwonContextsFromDocument(undefined)).toEqual([]);
});

it('제목과 첨부 정보가 모두 없는 상세는 보고서로 추정하지 않는다', () => {
  const empty = documentOf('<table><tr><th>조사기관</th><td>국립문화유산연구원</td></tr></table>');
  expect(extractEminwonContextFromDocument(empty)).toBeNull();
  expect(extractEminwonContextsFromDocument(empty)).toEqual([]);
  expect(deriveReportTitleFromUploadedFiles([{ fileTitle: '' }])).toBe('');
  expect(deriveReportTitleFromUploadedFiles(null)).toBe('');
  expect(deriveReportTitleFromUploadedFiles(undefined)).toBe('');
});

it('문서 주소와 제목이 없어도 표의 보고서명은 읽고 없는 제목은 추정하지 않는다', () => {
  const doc = documentOf('<table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr></table>');
  Object.defineProperty(doc, 'location', { configurable: true, value: null });
  expect(extractTableFactsFromDocument(doc)).toMatchObject({ reportTitle: '왕궁리 발굴조사 보고서' });
  expect(extractReportTitleFromDocument(doc)).toBe('왕궁리 발굴조사 보고서');
  const empty = documentOf('<main></main>');
  Object.defineProperty(empty, 'location', { configurable: true, value: null });
  expect(extractReportTitleFromDocument(empty)).toBe('');
});

it('보고서명은 있지만 첨부가 없을 때 빈 파일명과 순번으로 상세 정보를 보존한다', () => {
  const doc = documentOf('<script></script><table><tr><th>보고서명</th><td>왕궁리 발굴조사 보고서</td></tr></table>');
  expect(extractEminwonContextFromDocument(doc)).toMatchObject({
    reportTitle: '왕궁리 발굴조사 보고서',
    fileTitle: '',
    originalFilename: '',
  });
  expect(extractEminwonContextsFromDocument(doc)).toMatchObject([
    { reportTitle: '왕궁리 발굴조사 보고서', fileTitle: '', originalFilename: '', sequenceNumber: '' },
  ]);
});

it('e-minwon 선택 목록은 범위를 벗어난 번호와 중복을 제거한다', () => {
  expect(chooseEminwonDownloadTargetIndexes(3, [2, 2, -1, 8, 1], 'download')).toEqual([2, 1]);
  expect(chooseEminwonDownloadTargetIndexes(3, [1], 'download')).toEqual([]);
  expect(chooseEminwonDownloadTargetIndexes(3, [], 'all')).toEqual([0, 1, 2]);
  expect(chooseEminwonDownloadTargetIndexes(1, [0], 'all')).toEqual([]);
  expect(chooseEminwonDownloadTargetIndexes(3, [], 'unknown')).toEqual([]);
  expect(chooseEminwonDownloadTargetIndexes(3, [0, 1.5, Number.NaN, 2], 'download')).toEqual([0, 2]);
});

it('같은 첨부의 중복 컨트롤은 하나로 세고 다른 출처는 제외한다', () => {
  const first = { sourceKind: 'heritage', downloadUrl: '/1.pdf', sequenceNumber: '' };
  const second = { sourceKind: 'heritage', downloadUrl: '/2.pdf', sequenceNumber: '' };
  const other = { sourceKind: 'other', downloadUrl: '/3.pdf', sequenceNumber: '' };
  expect(inferSequenceNumberForDownload(second, [first, first, other, second])).toBe('2');
  expect(inferSequenceNumberForDownload(first, [first, first])).toBe('');
  expect(inferSequenceNumberForDownload(null, [])).toBe('');
  expect(inferSequenceNumberForDownload({ ...second, sequenceNumber: ' 12 ' }, [first, second])).toBe('12');
  expect(inferSequenceNumberForDownload({ sourceKind: 'heritage', downloadUrl: '/missing.pdf' }, [first, second])).toBe(
    '',
  );
});

it('무형유산지식새김 도서 상세에서는 전체목록 대신 책 제목을 읽는다', () => {
  const doc = new DOMParser().parseFromString(
    '<main><h3><span>전체목록</span></h3><h3>간행물 자료</h3></main><div class="txts"><strong class="tt">한국민속종합조사보고서 제1편(전라남도)</strong></div>',
    'text/html',
  );
  expect(extractReportTitleFromDocument(doc, 'www.iha.go.kr')).toBe('한국민속종합조사보고서 제1편(전라남도)');
  expect(extractReportTitleFromDocument(doc, 'www.cihc.or.kr')).toBe('간행물 자료');
});

it('충남역사문화연구원 팝업과 다운로드에 같은 기본 기관을 쓰고 명시된 기관은 보존한다', () => {
  const host = 'www.cihc.or.kr';
  expect(reportAgency(host, '', '')).toBe('충남역사문화연구원');
  expect(reportAgency(host, '공주시', '', '충남역사문화연구원')).toBe('공주시');
  expect(reportAgency('www.heritage.go.kr', '', '')).toBe('');
});
