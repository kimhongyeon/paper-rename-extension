import assert from 'node:assert/strict';
import { it } from 'vitest';
import { parseResultText, parseScholarResultRow, readRissRowFields } from './result-rows';

it('검색 행에 구분자만 있으면 저자나 발행기관을 만들어내지 않는다', () => {
  const result = parseResultText('백제 유적에 대한 조사 연구\n| |', 'KCI');
  assert.equal(result.titleMain, '백제 유적에 대한 조사 연구');
  assert.deepEqual(result.authors, []);
  assert.equal(result.publisher, '');
});

it('긴 검색 결과 행에서 기관을 찾지 못하면 다른 항목을 발행기관으로 만들지 않는다', () => {
  const result = parseResultText('Archaeological excavations\nJohn Smith | Proceedings | 2024 | online');
  assert.deepEqual(result.authors, ['John Smith']);
  assert.equal(result.year, '2024');
  assert.equal(result.publisher, '');
});

it('KCI 행에 연도가 연속으로 나와도 앞서 확인한 발행연도를 유지한다', () => {
  const result = parseResultText(
    '백제 유적의 공간 분포와 고고학적 해석에 관한 장문의 조사 연구\n홍길동\n한국고고학회\n고고학보\n2024\n2023',
    'KCI',
  );
  assert.equal(result.year, '2024');
  assert.equal(result.publisher, '한국고고학회');
});

const htmlDoc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

it('RISS 목록에 명시된 필드 경계를 읽고 빠진 필드를 추측하지 않는다', () => {
  const doc = htmlDoc(
    '<p class="etc"><span class="writer">이영희;박민수</span><span class="assigned">고구려발해학회</span><span>고구려발해연구</span><span>2023</span></p>',
  );
  assert.deepEqual(readRissRowFields(doc.body), {
    authors: ['이영희', '박민수'],
    publisher: '고구려발해학회',
    journalName: '고구려발해연구',
  });
  assert.deepEqual(readRissRowFields(htmlDoc('<p class="etc"><span class="writer">김철수</span></p>').body), {});
  assert.equal(
    readRissRowFields(
      htmlDoc('<p class="etc"><span class="writer"></span><span class="assigned">백제학회</span><span>2024</span></p>')
        .body,
    ).journalName,
    '',
  );
  assert.equal(
    readRissRowFields(
      htmlDoc(
        '<div class="etc"><span class="writer">김철수</span><span class="assigned">백제학회</span><div>2024</div></div>',
      ).body,
    ).journalName,
    '',
  );
});

it('실제 RISS 논문 목록의 연도 뒤 학술지와 권호를 읽는다', () => {
  const row = htmlDoc(`<p class="etc"><span class="writer"><a>김기섭</a></span>
    <span class="assigned"><a>공주대학교 백제문화연구소</a></span><span>2008</span>
    <span><a href="/search/detail/DetailView.do?p_mat_type=3a11008f85f7c51d&amp;control_no=1">백제문화</a></span>
    <span><a href="/search/detail/DetailView.do?p_mat_type=3a11008f85f7c51d&amp;v_control_no=2">Vol.38 No.-</a></span></p>`);
  assert.deepEqual(readRissRowFields(row.body), {
    authors: ['김기섭'],
    publisher: '공주대학교 백제문화연구소',
    journalName: '백제문화',
    volume: '38',
    issue: '',
  });
  const thesis = htmlDoc(
    '<p class="etc"><span class="writer">이차원</span><span class="assigned">서울시립대학교 일반대학원</span><span>2025</span><span>국내석사</span></p>',
  );
  assert.equal(readRissRowFields(thesis.body).journalName, '');
  const secondRow = htmlDoc(`<p class="etc"><span class="writer">차두원,오충현</span>
    <span class="assigned">한국전통조경학회</span><span>2022</span>
    <span><a href="/search/detail/DetailView.do?p_mat_type=3a11008f85f7c51d&amp;control_no=1">한국전통조경학회지</a></span>
    <span><a href="/search/detail/DetailView.do?p_mat_type=3a11008f85f7c51d&amp;v_control_no=2">Vol.40 No.1</a></span></p>`);
  assert.deepEqual(readRissRowFields(secondRow.body), {
    authors: ['차두원', '오충현'],
    publisher: '한국전통조경학회',
    journalName: '한국전통조경학회지',
    volume: '40',
    issue: '1',
  });
  const emptyLink = htmlDoc(
    `<p class="etc"><span class="writer">이차원</span><span class="assigned">서울시립대학교</span><span>2025</span><span><a href="?p_mat_type=3a11008f85f7c51d"></a></span></p>`,
  );
  assert.equal(readRissRowFields(emptyLink.body).journalName, '');
});

it('KCI 파이프 형식에서 저자와 발행기관, 권호와 쪽을 구분한다', () => {
  const result = parseResultText(
    '백제 성곽의 구조와 변천\n홍길동 | 김영희 | 한국고고학회 | 한국고고학보 | Vol.12 No.3 | pp.10-20 | 2024',
    'KCI',
    'https://www.kci.go.kr/search',
  );
  assert.deepEqual(result.authors, ['홍길동', '김영희']);
  assert.equal(result.publisher, '한국고고학회');
  assert.equal(result.journalName, '한국고고학보');
  assert.equal(result.year, '2024');
  assert.equal(result.volume, '12');
  assert.equal(result.issue, '3');
  assert.equal(result.pageFirst, '10');
  assert.equal(result.pageLast, '20');
});

it('빈 결과와 구글 스칼라 행이 없을 때 임의의 제목을 만들지 않는다', () => {
  assert.equal(parseResultText(null).titleMain, '');
  assert.equal(parseScholarResultRow(null).titleMain, '');
  assert.equal(parseScholarResultRow(htmlDoc('<main></main>').body).titleMain, '');
});

it('스칼라 제목에 배지만 있으면 저자와 연도는 읽되 제목을 만들지 않는다', () => {
  const doc = htmlDoc('<div class="gs_r"><h3 class="gs_rt">[PDF]</h3><div class="gs_a">홍길동 - 2024</div></div>');
  const result = parseScholarResultRow(doc.querySelector('.gs_r'));
  assert.equal(result.titleMain, '');
  assert.deepEqual(result.authors, ['홍길동']);
  assert.equal(result.year, '2024');
});

it('구글 학술검색 결과에서 없는 저자와 발행연도를 만들어 내지 않는다', () => {
  const doc = htmlDoc('<div class="gs_r"><h3 class="gs_rt">유적 조사 연구</h3></div>');
  const result = parseScholarResultRow(doc.querySelector('.gs_r'));
  assert.equal(result.titleMain, '유적 조사 연구');
  assert.deepEqual(result.authors, []);
  assert.equal(result.year, '');
});

it('KCI 결과에서 학술지 다음 분야를 추가 학술지로 오인하지 않는다', () => {
  const result = parseResultText('유적의 공간 분포 연구\n홍길동\n한국고고학회\n고고학보\n지역학', 'KCI');
  assert.equal(result.publisher, '한국고고학회');
  assert.equal(result.journalName, '고고학보');
  assert.deepEqual(result.authors, ['홍길동']);
});

it('KCI 검색 결과에 저자가 없으면 발행기관을 저자로 쓰지 않는다', () => {
  for (const row of [
    '유적의 공간 분포 연구\n한국고고학회\n고고학보',
    '유적의 공간 분포 연구\n한국고고학회 | 고고학보 | 2024',
  ]) {
    const result = parseResultText(row, 'KCI');
    assert.deepEqual(result.authors, []);
    assert.equal(result.publisher, '한국고고학회');
  }
});

it('KCI 결과에 제목만 있으면 뒤의 서지 항목을 만들어내지 않는다', () => {
  const result = parseResultText('백제 유적의 공간 연구', 'KCI');
  assert.equal(result.titleMain, '백제 유적의 공간 연구');
  assert.deepEqual(result.authors, []);
  assert.equal(result.publisher, '');
  assert.equal(result.journalName, '');
  assert.equal(result.year, '');
});

it('KCI 목록에 기관을 식별할 수 없으면 첫 항목만 저자로 쓰고 발행기관을 만들어내지 않는다', () => {
  const result = parseResultText('백제 유적의 공간 연구\n홍길동 | 미분류 | 2024', 'KCI');
  assert.deepEqual(result.authors, ['홍길동']);
  assert.equal(result.year, '2024');
  assert.equal(result.journalName, '');
  assert.equal(result.publisher, '');
});

it('KCI 목록에 학술지명이 없으면 권호와 날짜를 학술지명으로 쓰지 않는다', () => {
  const result = parseResultText('백제 유적의 공간 연구\n홍길동 | 한국고고학회 | (12) | pp.10-20 | 2024', 'KCI');
  assert.deepEqual(result.authors, ['홍길동']);
  assert.equal(result.publisher, '한국고고학회');
  assert.equal(result.journalName, '');
  assert.equal(result.year, '2024');
  assert.equal(result.pageFirst, '10');
});

it('RISS 줄바꿈 목록에 저자가 없으면 학교 이름을 저자로 쓰지 않는다', () => {
  const result = parseResultText('학위논문\n백제 유적의 공간 연구\n서울대학교 2024', 'RISS');
  assert.deepEqual(result.authors, []);
  assert.equal(result.publisher, '서울대학교');
  assert.equal(result.year, '2024');
  const withAuthor = parseResultText('학위논문\n백제 유적의 공간 연구\n홍길동\n서울대학교 2024', 'RISS');
  assert.deepEqual(withAuthor.authors, ['홍길동']);
  assert.equal(withAuthor.publisher, '서울대학교');
  const yearWithInstitution = parseResultText('백제 유적의 공간 연구\n홍길동 | 서울대학교 2024 | 국내석사', 'RISS');
  assert.deepEqual(yearWithInstitution.authors, ['홍길동']);
  assert.equal(yearWithInstitution.publisher, '서울대학교');
  assert.equal(yearWithInstitution.year, '2024');
  const emptyAuthor = parseResultText('백제 유적의 공간 연구\n| 백제학회 | 백제학보 | 2024', 'RISS');
  assert.deepEqual(emptyAuthor.authors, []);
  assert.equal(emptyAuthor.publisher, '백제학회');
});

it('KCI 줄바꿈 목록에서 숫자 권호와 쪽, 연도를 각각 읽는다', () => {
  const result = parseResultText(
    '백제 유적의 공간 연구\n홍길동\n한국고고학회\n한국고고학보\n12(3)\npp.10-20\n2024',
    'KCI',
  );
  assert.equal(result.volume, '12');
  assert.equal(result.issue, '3');
  assert.equal(result.pageFirst, '10');
  assert.equal(result.pageLast, '20');
  assert.equal(result.year, '2024');
});

it('RISS 결과에서 출판기관과 연도를 모르면 다른 정보를 만들어내지 않는다', () => {
  const result = parseResultText('학위논문 1\n백제 유적의 조사와 연구\n원문보기', 'RISS');
  assert.equal(result.titleMain, '백제 유적의 조사와 연구');
  assert.equal(result.publisher, '');
  assert.equal(result.year, '');
  const withAuthor = parseResultText('학위논문 1\n백제 유적의 조사와 연구\n홍길동', 'RISS');
  assert.deepEqual(withAuthor.authors, ['홍길동']);
  assert.equal(withAuthor.publisher, '');
});

it('RISS 결과에 제목 없이 검색 화면 문구만 있으면 서지를 만들어내지 않는다', () => {
  const result = parseResultText('검색 결과\n원문보기\n다운로드', 'RISS');
  assert.equal(result.titleMain, '');
  assert.deepEqual(result.authors, []);
  assert.equal(result.publisher, '');
  assert.equal(result.year, '');
  const titled = parseResultText('정보 검색 결과 분석에 관한 연구\n홍길동', 'RISS');
  assert.equal(titled.titleMain, '정보 검색 결과 분석에 관한 연구');
  assert.deepEqual(titled.authors, ['홍길동']);
  const startsWithSearch = parseResultText('검색 결과 분석에 관한 연구\n홍길동', 'RISS');
  assert.equal(startsWithSearch.titleMain, '검색 결과 분석에 관한 연구');
});

it('RISS search result text yields thesis metadata for original-view clicks', () => {
  const actual = parseResultText(
    `
    학위논문 1
    백제 한성기 몽촌토성의 축조 목적과 기능
    이차원 | 서울시립대학교 일반대학원 | 2025 | 국내석사
    원문보기 목차검색조회 음성듣기
  `,
    'RISS',
    'https://www.riss.kr/search/Search.do?query=몽촌토성',
  );

  assert.deepEqual(actual.authors, ['이차원']);
  assert.equal(actual.titleMain, '백제 한성기 몽촌토성의 축조 목적과 기능');
  assert.equal(actual.publisher, '서울시립대학교 일반대학원');
  assert.equal(actual.year, '2025');
});

it('RISS search result text without pipes still avoids page-title fallback', () => {
  const actual = parseResultText(
    `
    RISS 검색 — 통합검색
    학위논문 1
    백제 한성기 몽촌토성의 축조 목적과 기능
    이차원 서울시립대학교 일반대학원 2025 국내석사
    원문보기 목차검색조회 음성듣기
  `,
    'RISS',
    'https://www.riss.kr/search/Search.do?query=%EB%AA%BD%EC%B4%8C%ED%86%A0%EC%84%B1',
  );

  assert.deepEqual(actual.authors, ['이차원']);
  assert.equal(actual.titleMain, '백제 한성기 몽촌토성의 축조 목적과 기능');
  assert.equal(actual.publisher, '서울시립대학교 일반대학원');
  assert.equal(actual.year, '2025');
});

it.each([
  ['김철수 백제학회 백제학보 2024', ['김철수'], '백제학회', '백제학보'],
  ['김철수 백제학회 백제학보', ['김철수'], '백제학회', '백제학보'],
  ['이영희;박민수 고구려발해학회 고구려발해학보 2023', ['이영희', '박민수'], '고구려발해학회', '고구려발해학보'],
  ['김철수 | 백제학회 | 백제학보 | 2024', ['김철수'], '백제학회', '백제학보'],
])('RISS 목록에서 저자와 발행기관을 분리한다: %s', (line, authors, publisher, journal) => {
  const actual = parseResultText(`논문 제목\n${line}\n원문 다운로드`, 'RISS');
  assert.deepEqual(actual.authors, authors);
  assert.equal(actual.publisher, publisher);
  assert.equal(actual.journalName, journal);
});

it('dCollection search result row text yields the clicked paper metadata', () => {
  const actual = parseResultText(
    `
    107  분산점칼만필터를 이용한 휴머노이드 로봇 SLAM 아키텍쳐
    유정기 | 大田大學校 産業技術硏究所 | 2015 | 산업기술연구소 論文集 | Vol.26 No.2
    원문보기
    For a humanoid robot, its non-linear constraints have to be considered for developing a navigation architecture.
  `,
    'dCollection',
    'https://uos.dcollection.net/search',
  );

  assert.deepEqual(actual.authors, ['유정기']);
  assert.equal(actual.titleMain, '분산점칼만필터를 이용한 휴머노이드 로봇 SLAM 아키텍쳐');
  assert.equal(actual.journalName, '산업기술연구소 論文集');
  assert.equal(actual.volume, '26');
  assert.equal(actual.issue, '2');
  assert.equal(actual.year, '2015');
});

it('kci search rows ignore badges and pick the article title', () => {
  const rowText = '[PDF] 백제 한성기 몽촌토성의 성격과 기능\n이차원\n백제학보 53 (2025) 5-60\nkci 피인용 12';
  const meta = parseResultText(rowText, 'KCI', 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereSearch.kci');

  assert.equal(meta.titleMain, '백제 한성기 몽촌토성의 성격과 기능');
});

it('kci unified search row parses authors, journal, publisher, and year', () => {
  // 실제 KCI innerText는 파이프 없이 줄바꿈으로 필드가 분리된다.
  const rowText = [
    '4.',
    'KCI 등재',
    '충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰',
    '정태영',
    '정락현',
    '백제학회',
    '백제학보',
    '(54)',
    'pp.41~93',
    '2025.11',
    '한국고대사',
    'KCI 피인용 횟수 : 0',
    'KCI 원문',
  ].join('\n');
  const meta = parseResultText(rowText, 'KCI', 'https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci');

  assert.equal(meta.titleMain, '충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰');
  assert.deepEqual(meta.authors, ['정태영', '정락현']);
  assert.equal(meta.journalName, '백제학보');
  assert.equal(meta.publisher, '백제학회');
  assert.equal(meta.year, '2025');
  assert.equal(meta.pageFirst, '41');
  assert.equal(meta.pageLast, '93');
});

it('kci unified search rows generalize across field variants', () => {
  const rows = [
    {
      text: [
        '1.',
        'KCI 후보',
        '강원지역 제철 유적의 특징- 10년 간의 조사 성과를 중심으로 -',
        '심재연',
        '강원문화연구소',
        '강원문화연구',
        '50()',
        'pp.43~80',
        '2024.12',
        '기타인문학',
        'KCI 피인용 횟수 : 0',
      ].join('\n'),
      expect: { authors: ['심재연'], journalName: '강원문화연구', publisher: '강원문화연구소', year: '2024' },
    },
    {
      text: [
        '2.',
        'KCI 등재',
        '전북 동부지역 제철유적에 대한 접근법',
        '김상민',
        '영남고고학회',
        '영남고고학',
        '(93)',
        'pp.29~52',
        '2022.05',
        '역사학',
        'KCI 피인용 횟수 : 4',
      ].join('\n'),
      expect: { authors: ['김상민'], journalName: '영남고고학', publisher: '영남고고학회', year: '2022' },
    },
    {
      text: [
        '3.',
        'KCI 후보',
        '무주군 제철유적의 현황과 그 의미',
        '곽장근',
        '한국학미래진흥원',
        '전북학연구',
        '13()',
        'pp.1~26',
        '2024.12',
        '지역학',
        'KCI 피인용 횟수 : 0 | KCI 원문',
      ].join('\n'),
      expect: { authors: ['곽장근'], journalName: '전북학연구', publisher: '한국학미래진흥원', year: '2024' },
    },
  ];

  rows.forEach(({ text, expect }) => {
    const meta = parseResultText(text, 'KCI', 'https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci');
    assert.deepEqual(meta.authors, expect.authors, JSON.stringify(expect));
    assert.equal(meta.journalName, expect.journalName, JSON.stringify(expect));
    assert.equal(meta.publisher, expect.publisher, JSON.stringify(expect));
    assert.equal(meta.year, expect.year, JSON.stringify(expect));
  });
});

it('kci unified search row with merged number and badge line still finds the title', () => {
  // 통합검색 결과는 행 번호("4.")와 배지("KCI 등재")가 한 줄로 렌더링된다.
  const rowText =
    '4. KCI 등재\n충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰\n정태영 | 정락현 | 백제학회 | 백제학보 | (54) | pp.41~93 | 2025.11 | 한국고대사\nKCI 피인용 횟수 : 0\nKCI 원문';
  const meta = parseResultText(rowText, 'KCI', 'https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci');

  assert.equal(meta.titleMain, '충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰');
  assert.deepEqual(meta.authors, ['정태영', '정락현']);
  assert.equal(meta.year, '2025');

  const rowText2 =
    '2 . KCI 등재\n전북 동부지역 제철유적에 대한 접근법\n김상민 | 영남고고학회 | 영남고고학 | (93) | pp.29~52 | 2022.05 | 역사학';
  const meta2 = parseResultText(rowText2, 'KCI', 'https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci');
  assert.equal(meta2.titleMain, '전북 동부지역 제철유적에 대한 접근법');
});

it('Google Scholar result rows yield title, authors, journal and year', () => {
  const document = htmlDoc(`<div class="gs_r gs_or gs_scl"><div class="gs_ri">
    <h3 class="gs_rt"><span class="gs_ctg2">[PDF]</span> <a href="#">백제 한성기 토기의 편년</a></h3>
    <div class="gs_a">김철수, 이영희 - 백제학보, 2024 - kci.go.kr</div></div></div>`);
  const actual = parseScholarResultRow(document.querySelector('.gs_r'), 'https://scholar.google.co.kr/scholar?q=x');
  assert.equal(actual.titleMain, '백제 한성기 토기의 편년');
  assert.deepEqual(actual.authors, ['김철수', '이영희']);
  assert.equal(actual.journalName, '백제학보');
  assert.equal(actual.year, '2024');
});

// ── 0.2.1: 다인 공저, 뷰어 재사용, JSON-LD @graph, 학위논문 BibTeX 정합성 ──

it('KCI 줄바꿈 결과에서 분야나 설명이 나오면 뒤의 정보를 서지로 오인하지 않는다', () => {
  const result = parseResultText(
    '백제 유적 조사 연구\n홍길동\n한국고고학회\n한국고고학보\n12(3)\npp.10-20\n2024\nAbstract available\n2099',
    'KCI',
  );
  assert.equal(result.journalName, '한국고고학보');
  assert.equal(result.volume, '12');
  assert.equal(result.issue, '3');
  assert.equal(result.pageFirst, '10');
  assert.equal(result.pageLast, '20');
  assert.equal(result.year, '2024');
});

it('스칼라 행이 DOM 요소가 아니면 추출하지 않는다', () => {
  const invalid = {} as Element;
  assert.equal(parseScholarResultRow(invalid, 'https://scholar.google.com').titleMain, '');
  assert.equal(parseScholarResultRow(invalid, 'https://scholar.google.com').year, '');
});
