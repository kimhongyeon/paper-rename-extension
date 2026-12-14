import { expect, it } from 'vitest';
import { extractReportTitleFromDocument, reportAgency } from '../../../src/core/extract/report/page-extractors';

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
