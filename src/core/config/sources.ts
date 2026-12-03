// 출처 이름. 컨텍스트·세션 저장소·사이트 어댑터의 legacySource에 그대로 남는 값이라 글자를 바꾸지 않는다.
// 원본: legacy-paper/src/constants.js와 legacy-archreport/src/constants.js의 SOURCES(4.14에 옮김).

/** 논문 쪽 출처 이름 */
export const PAPER_SOURCES = {
  RISS: 'RISS',
  KCI: 'KCI',
  KISS: 'KISS',
  DBPIA: 'DBpia',
  EARTICLE: 'eArticle',
  SCHOLAR: '교보 스콜라',
  KOREASCIENCE: 'KoreaScience',
  SCIENCEON: 'ScienceON',
  KRM: 'KRM',
  DCOLLECTION: 'dCollection',
  SEOUL_HISTORY: '서울역사',
  UNKNOWN: 'unknown',
} as const;

/** 보고서 쪽 출처 이름 */
export const REPORT_SOURCES = {
  HERITAGE: 'heritage',
  EMINWON: 'e-minwon',
  NRICH: 'nrich',
  CIHC: 'cihc',
  IHA: 'iha',
  UNKNOWN: 'unknown',
} as const;

/** e-minwon 호스트. 백그라운드가 ZIP 다운로드를 가릴 때 쓴다. */
export const EMINWON_HOST = 'e-minwon.go.kr';
