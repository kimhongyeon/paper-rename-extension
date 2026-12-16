import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it, vi } from 'vitest';
import * as citation from '../../../tests/helpers/paper-citation-adapter';
import * as sitePolicy from '../sites/site-policy';
import * as filename from '../../../tests/helpers/paper-filename-adapter';
import { extractPaperMetadata } from './paper-document';
import { findCitationExportText } from './standard/citation-export';

const htmlDoc = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const parseFixtureHtml = (html: string, url: string) => extractPaperMetadata(htmlDoc(html), url);
function fixture(name: string) {
  return fs.readFileSync(path.resolve('tests/fixtures/paper', name), 'utf8');
}
it('RISS thesis detail facts extract Korean labels and thesis publisher', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head><title>RISS 학위논문</title></head>
    <body>
      <div class="locationW">학위논문</div>
      <section id="thesisInfoDiv">
        <h3 class="title">백제 한성기 몽촌토성의 축조 목적과 기능</h3>
        <div class="infoDetailL">
          <ul>
            <li><span class="strong">저자</span> 이차원</li>
            <li><span class="strong">학위논문사항</span> 서울시립대학교 일반대학원, 국사학과, 국내석사, 2025</li>
            <li><span class="strong">발행년도</span> 2025</li>
          </ul>
        </div>
      </section>
    </body>
    </html>
  `,
    'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09',
  );

  assert.deepEqual(actual.authors, ['이차원']);
  assert.equal(actual.titleMain, '백제 한성기 몽촌토성의 축조 목적과 기능');
  assert.equal(actual.publisher, '서울시립대학교 국사학과 석사학위논문');
  assert.equal(actual.thesisInstitution, '서울시립대학교');
  assert.equal(actual.thesisDept, '국사학과');
  assert.equal(actual.thesisDegree, '석사학위논문');
  assert.equal(actual.year, '2025');
});

it('RISS search page title is not accepted as paper title', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head><title>RISS 검색 — 통합검색</title></head>
    <body>
      <h1>RISS 검색 — 통합검색</h1>
    </body>
    </html>
  `,
    'https://www.riss.kr/search/Search.do?query=%EB%AA%BD%EC%B4%8C%ED%86%A0%EC%84%B1',
  );

  assert.equal(actual.titleMain, '');
});

it('RISS search result list page does not merge all result authors for popup metadata', () => {
  const authorNodes = [
    { textContent: '김영애' },
    { textContent: '채경화' },
    { textContent: '손영준' },
    { textContent: '양재명' },
    { textContent: '구찬동' },
    { textContent: '김준홍' },
    { textContent: '김역군' },
    { textContent: '정성원' },
  ];
  const doc = {
    title: 'RISS 검색 - 통합검색',
    documentElement: {
      textContent: '김영애 채경화 손영준 양재명 구찬동 김준홍 김역군 정성원 2026',
    },
    body: {
      textContent: '김영애 채경화 손영준 양재명 구찬동 김준홍 김역군 정성원 2026',
    },
    querySelector: () => null,
    querySelectorAll: (selector: string) => (selector.includes('author') ? authorNodes : []),
  };

  // 원본처럼 DOM 흉내 객체를 넘긴다.
  const actual = extractPaperMetadata(doc as unknown as Document, 'https://www.riss.kr/search/Search.do?query=test');

  assert.equal(actual.titleMain, '');
  assert.deepEqual(actual.authors, []);
  assert.equal(actual.year, '');
});

it('KCI DOM metadata uses article title and journalInfo instead of UI text', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <body>
      <button class="title">초록 열기 닫기 버튼</button>
      <h3 id="artiTitle">백제 한성기 몽촌토성의 성격과 기능</h3>
      <div class="author"><a>이차원 Lee ChaWon 1</a></div>
      <div class="author"><a>이차원 Lee ChaWon 1</a></div>
      <div class="journalInfo">
        <span class="jounal"><a>백제학보</a></span>
        <span class="vol">2025, vol., no.53, pp. 5-60</span>
        <span class="pub"><a>백제학회</a></span>
      </div>
    </body>
    </html>
  `,
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959',
  );

  assert.deepEqual(actual.authors, ['이차원']);
  assert.equal(actual.titleMain, '백제 한성기 몽촌토성의 성격과 기능');
  assert.equal(actual.journalName, '백제학보');
  assert.equal(actual.issue, '53');
  assert.equal(actual.publisher, '백제학회');
  assert.equal(actual.year, '2025');
});

it('KCI realistic page prefers citation metadata over UI button text', () => {
  const actual = parseFixtureHtml(
    fixture('kci-realistic.html'),
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959',
  );

  assert.deepEqual(actual.authors, ['이차원']);
  assert.equal(actual.titleMain, '백제 한성기 몽촌토성의 성격과 기능');
  assert.equal(actual.journalName, '백제학보');
  assert.equal(actual.issue, '53');
  assert.equal(actual.pageFirst, '5');
  assert.equal(actual.pageLast, '60');
});

it('KCI metadata ignores UI tab labels in issue field', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head>
      <title>KCI</title>
      <meta name="citation_title" content="인공지능(AI) 기반 역사학 연구와 역사교육의 연구 동향 및 과제">
      <meta name="citation_author" content="조원진">
      <meta name="citation_author" content="조영광">
      <meta name="citation_journal_title" content="고조선단군학">
      <meta name="citation_volume" content="59">
      <meta name="citation_issue" content="논문정보">
      <meta name="citation_publisher" content="고조선단군학회">
      <meta name="citation_publication_date" content="2026">
    </head>
    <body>
      <nav>논문정보 초록 참고문헌</nav>
    </body>
    </html>
  `,
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003999999',
  );

  assert.equal(actual.volume, '59');
  assert.equal(actual.issue, '');

  const rendered = filename.renderFilename(actual, filename.safeSettings());
  assert.equal(
    rendered,
    '조원진·조영광, 2026, 「인공지능(AI) 기반 역사학 연구와 역사교육의 연구 동향 및 과제」, 『고조선단군학』 제59호, 고조선단군학회.pdf',
  );
});

const fixtureCases: [string, string, string, string, string, string][] = [
  [
    'riss.html',
    'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1',
    'RISS',
    '근대 문학의 매체성과 독자',
    '한국문학연구',
    '2025',
  ],
  [
    'kci.html',
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci',
    'KCI',
    '한국 고전 서사의 공간 연구',
    '고전문학과 해석',
    '2024',
  ],
  [
    'kci-realistic.html',
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959',
    'KCI',
    '백제 한성기 몽촌토성의 성격과 기능',
    '백제학보',
    '2025',
  ],
  ['kiss.html', 'https://kiss.kstudy.com/Detail/Ar?key=1', 'KISS', '일제강점기 잡지 번역의 양상', '현대문학사', '2023'],
  [
    'dbpia.html',
    'https://www.dbpia.com/journal/articleDetail?nodeId=1',
    'DBpia',
    '문학장과 출판 네트워크',
    '인문학연구',
    '2022',
  ],
  [
    'dbpia.html',
    'https://www.dbpia.co.kr/journal/articleDetail?nodeId=1',
    'DBpia',
    '문학장과 출판 네트워크',
    '인문학연구',
    '2022',
  ],
  ['earticle.html', 'https://www.earticle.net/Article/A1', 'eArticle', '근대 독서 문화의 형성', '독서문화연구', '2021'],
  [
    'scholar.html',
    'https://scholar.kyobobook.co.kr/article/detail/1',
    '교보 스콜라',
    '서사 구조와 기억의 정치',
    '문화와 서사',
    '2020',
  ],
  [
    'scholar.html',
    'https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/1',
    '교보 스콜라',
    '서사 구조와 기억의 정치',
    '문화와 서사',
    '2020',
  ],
  [
    'koreascience.html',
    'https://www.koreascience.or.kr/article/JAKO202400000000001.page',
    'KoreaScience',
    '과학기술 지식정보 활용 연구',
    '정보관리학회지',
    '2024',
  ],
  [
    'scienceon.html',
    'https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=ART002255251',
    'ScienceON',
    '데이터 기반 연구성과 분석',
    '한국데이터정보과학회지',
    '2023',
  ],
  [
    'krm.html',
    'https://www.krm.or.kr/krmts/search/detailView.html?category=ResearchPaper&dbGubun=SD&local_id=10061537',
    'KRM',
    '지역 문화 연구의 자료화 방안',
    '인문사회연구',
    '2022',
  ],
];

fixtureCases.forEach(([file, url, source, title, journal, year]) => {
  it(`${source} fixture extracts key metadata`, () => {
    const actual = parseFixtureHtml(fixture(file), url);
    assert.equal(actual.source, source);
    assert.equal(actual.titleMain, title);
    assert.equal(actual.journalName, journal);
    assert.equal(actual.year, year);
    assert.ok(actual.authors.length >= 1);
  });
});

it('eArticle metadata removes trailing navigation link labels', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head><title>eArticle</title></head>
    <body>
      <h2 class="articleTitle">2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발</h2>
      <ul>
        <li><strong>저자</strong> 문상필</li>
        <li><strong>학술지명</strong> 한국인공지능교육학회 학술대회</li>
        <li><strong>권</strong> 2022한국인공지능교육학회동계학술대회2022.12<a href="#">바로가기</a></li>
        <li><strong>발행기관</strong> 한국인공지능교육학회 <a href="#">바로가기</a></li>
        <li><strong>발행년도</strong> 2022</li>
      </ul>
    </body>
    </html>
  `,
    'https://www.earticle.net/Article/A1',
  );

  assert.equal(actual.publisher, '한국인공지능교육학회');
  assert.equal(actual.volume, '2022한국인공지능교육학회동계학술대회2022.12');

  const rendered = filename.renderFilename(actual, filename.safeSettings());
  assert.equal(
    rendered,
    '문상필, 2022, 「2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발」, 『한국인공지능교육학회 학술대회』 2022한국인공지능교육학회동계학술대회2022.12, 한국인공지능교육학회.pdf',
  );
  assert.ok(!rendered.includes('바로가기'));
});

it('ScienceON ignores AI helper open-source modal labels as issue metadata', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head>
      <meta name="citation_title" content="[\ub17c\ubb38]\uc2dc\uac01\uc608\uc220 \uc791\uac00 \uae30\ub85d\ubb3c \uc218\uc9d1\uc804\ub7b5 \ubc0f \uae30\ub85d\uc815\ubcf4 \uad00\ub9ac \uc5f0\uad6c" />
      <meta name="citation_author" content="\uc815\uacf5\uc8fc" />
      <meta name="citation_author" content="\ubc15\uc8fc\uc11d" />
      <meta name="citation_journal_title" content="\uae30\ub85d\ud559\uc5f0\uad6c = The Korean Journal of Archival Studies" />
      <meta name="citation_volume" content="40" />
      <meta name="citation_publication_date" content="2014" />
      <meta name="citation_publisher" content="\ud55c\uad6d\uae30\ub85d\ud559\ud68c" />
    </head>
    <body>
      <h1>[\ub17c\ubb38]\uc2dc\uac01\uc608\uc220 \uc791\uac00 \uae30\ub85d\ubb3c \uc218\uc9d1\uc804\ub7b5 \ubc0f \uae30\ub85d\uc815\ubcf4 \uad00\ub9ac \uc5f0\uad6c</h1>
      <aside id="openSourceNotice">
        <dl>
          <dt>NLLB(No Language Left Behind) 200</dt>
          <dd>
            <a href="https://huggingface.co/facebook/nllb-200-3.3B">https://huggingface.co/facebook/nllb-200-3.3B</a>
            License : cc-by-nc-4.0
          </dd>
        </dl>
      </aside>
    </body>
    </html>
  `,
    'https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO201415048149463&SITE=CLICK',
  );

  assert.deepEqual(actual.authors, ['\uc815\uacf5\uc8fc', '\ubc15\uc8fc\uc11d']);
  assert.equal(
    actual.titleMain,
    '\uc2dc\uac01\uc608\uc220 \uc791\uac00 \uae30\ub85d\ubb3c \uc218\uc9d1\uc804\ub7b5 \ubc0f \uae30\ub85d\uc815\ubcf4 \uad00\ub9ac \uc5f0\uad6c',
  );
  assert.equal(actual.journalName, '\uae30\ub85d\ud559\uc5f0\uad6c');
  assert.equal(actual.volume, '40');
  assert.equal(actual.issue, '');

  const rendered = filename.renderFilename(actual, filename.safeSettings());
  assert.equal(
    rendered,
    '\uc815\uacf5\uc8fc\u00b7\ubc15\uc8fc\uc11d, 2014, \u300c\uc2dc\uac01\uc608\uc220 \uc791\uac00 \uae30\ub85d\ubb3c \uc218\uc9d1\uc804\ub7b5 \ubc0f \uae30\ub85d\uc815\ubcf4 \uad00\ub9ac \uc5f0\uad6c\u300d, \u300e\uae30\ub85d\ud559\uc5f0\uad6c\u300f \uc81c40\ud638, \ud55c\uad6d\uae30\ub85d\ud559\ud68c.pdf',
  );
});

it('Seoul History archive research article metadata is parsed', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head>
      <title>조선 전기 청기와의 제작과 유약 원료의 수급문제</title>
      <meta property="og:title" content="조선 전기 청기와의 제작과 유약 원료의 수급문제">
    </head>
    <body>
      <h3 class="fs40">조선 전기 청기와의 제작과 유약 원료의 수급문제</h3>
      <ol>
        <li><i class="dot"></i><b>저자</b><span>이지희</span></li>
        <li><i class="dot"></i><b>발행</b><span>2022-06</span></li>
        <li><i class="dot"></i><b>게재지</b><span>서울과 역사 111</span></li>
      </ol>
      <a href="/common/file/fileDown.do?accSn=2212200487&amp;accTy=bbsctt&amp;ordr=0">원문 다운로드</a>
    </body>
    </html>
  `,
    'https://history.seoul.go.kr/archive/bbsctt/view.do?bbscttSn=2212200487&sc_bbsctt_field_sn=0009&key=2210200030',
  );

  assert.equal(actual.source, '서울역사');
  assert.deepEqual(actual.authors, ['이지희']);
  assert.equal(actual.titleMain, '조선 전기 청기와의 제작과 유약 원료의 수급문제');
  assert.equal(actual.year, '2022');
  assert.equal(actual.journalName, '서울과 역사');
  assert.equal(actual.volume, '111');
  assert.equal(actual.publisher, '서울역사편찬원');
  assert.ok(
    sitePolicy.isAcademicSite(
      'https://history.seoul.go.kr/common/file/fileDown.do?accSn=2212200487&accTy=bbsctt&ordr=0',
    ),
  );

  assert.equal(
    filename.renderFilename(actual, filename.safeSettings()),
    '이지희, 2022, 「조선 전기 청기와의 제작과 유약 원료의 수급문제」, 『서울과 역사』 제111호, 서울역사편찬원.pdf',
  );
});

it('Google Scholar meta tags are correctly parsed from HTML', () => {
  const html = `
    <!doctype html>
    <html>
    <head>
      <meta name="citation_title" content="태안읍성의 이전 의미와 굴포운하">
      <meta name="citation_author" content="이경복">
      <meta name="citation_author" content="김영희">
      <meta name="citation_journal_title" content="충청학과 충청문화">
      <meta name="citation_publication_date" content="2007/12/31">
      <meta name="citation_volume" content="10">
      <meta name="citation_issue" content="2">
      <meta name="citation_firstpage" content="120">
      <meta name="citation_lastpage" content="150">
      <meta name="citation_publisher" content="충청학회">
    </head>
    <body>
      <table>
        <tr><th>저자</th><td>모든 권리 보유</td></tr>
        <tr><th>제목</th><td>고객센터</td></tr>
        <tr><th>발행연도</th><td>2008</td></tr>
      </table>
    </body>
    </html>
  `;
  const actual = parseFixtureHtml(
    html,
    'https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/4010028835542',
  );

  assert.equal(actual.source, '교보 스콜라');
  assert.equal(actual.titleMain, '태안읍성의 이전 의미와 굴포운하');
  assert.deepEqual(actual.authors, ['이경복', '김영희']);
  assert.equal(actual.journalName, '충청학과 충청문화');
  assert.equal(actual.year, '2007');
  assert.equal(actual.volume, '10');
  assert.equal(actual.issue, '2');
  assert.equal(actual.pageFirst, '120');
  assert.equal(actual.pageLast, '150');
  assert.equal(actual.publisher, '충청학회');
});

it('Dublin Core meta tags are correctly parsed from unknown host', () => {
  const html = `
    <!doctype html>
    <html>
    <head>
      <meta name="DC.title" content="조선 후기 읍성의 축조와 공간 재편">
      <meta name="DC.creator" content="홍길동">
      <meta name="DC.publisher" content="조선역사학회">
      <meta name="DC.issued" content="1999-05-10">
    </head>
    <body>
      <p>본문 내용...</p>
    </body>
    </html>
  `;
  const actual = parseFixtureHtml(html, 'https://nonacademic.example.com/some-page');

  assert.equal(actual.source, 'unknown');
  assert.equal(actual.titleMain, '조선 후기 읍성의 축조와 공간 재편');
  assert.deepEqual(actual.authors, ['홍길동']);
  assert.equal(actual.publisher, '조선역사학회');
  assert.equal(actual.year, '1999');
});

it('Open Graph and title tag fallbacks are correctly parsed from unknown host', () => {
  const html = `
    <!doctype html>
    <html>
    <head>
      <title>일반 블로그 글 제목: 서브 타이틀</title>
      <meta property="og:site_name" content="티스토리">
      <meta name="author" content="김영희;박철수">
    </head>
    <body>
      <p>이 글은 2024년도 연구에 관한 것입니다.</p>
    </body>
    </html>
  `;
  const actual = parseFixtureHtml(html, 'https://blog.example.com/post/123');

  assert.equal(actual.source, 'unknown');
  assert.equal(actual.titleMain, '일반 블로그 글 제목');
  assert.equal(actual.titleSub, '서브 타이틀');
  assert.deepEqual(actual.authors, ['김영희', '박철수']);
  assert.equal(actual.journalName, '티스토리');
  assert.equal(actual.year, '2024');
});

it('JSON-LD metadata is correctly parsed from unknown host', () => {
  const html = `
    <!doctype html>
    <html>
    <head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "ScholarlyArticle",
        "headline": "JSON-LD 기반의 구조화된 서지 정보 추출법",
        "author": [
          { "@type": "Person", "name": "이순신" },
          { "@type": "Person", "name": "강감찬" }
        ],
        "datePublished": "2026-06-15",
        "publisher": {
          "@type": "Organization",
          "name": "대한학술원"
        },
        "isPartOf": {
          "@type": "Periodical",
          "name": "구조화데이터학보"
        },
        "pageStart": "150",
        "pageEnd": "180"
      }
      </script>
    </head>
    <body>
      <p>Content</p>
    </body>
    </html>
  `;
  const actual = parseFixtureHtml(html, 'https://blog.example.com/ld-json-post');

  assert.equal(actual.source, 'unknown');
  assert.equal(actual.titleMain, 'JSON-LD 기반의 구조화된 서지 정보 추출법');
  assert.deepEqual(actual.authors, ['이순신', '강감찬']);
  assert.equal(actual.publisher, '대한학술원');
  assert.equal(actual.journalName, '구조화데이터학보');
  assert.equal(actual.year, '2026');
  assert.equal(actual.pageFirst, '150');
  assert.equal(actual.pageLast, '180');
});

it('isAcademicMainPage returns true for main page URLs and yields empty metadata', () => {
  const rissMain = 'https://www.riss.kr/index.do';
  const rissProxyMain = 'https://www-riss-kr-ssl.openlib.uos.ac.kr/';

  const doc = {
    title: 'RISS(리스,학술연구정보서비스) 국내·국외 학술정보를 제공하는 대국민 서비스',
    documentElement: { textContent: 'Copyright KERIS. ALL RIGHTS RESERVED.' },
    body: { textContent: 'Copyright KERIS. ALL RIGHTS RESERVED.' },
  };

  const parsed1 = extractPaperMetadata(doc as unknown as Document, rissMain);
  assert.equal(parsed1.titleMain, '');
  assert.deepEqual(parsed1.authors, []);

  const parsed2 = extractPaperMetadata(doc as unknown as Document, rissProxyMain);
  assert.equal(parsed2.titleMain, '');
  assert.deepEqual(parsed2.authors, []);
});

it('copyright notices are not titles or authors', () => {
  const doc = {
    title: 'Copyright KERIS. ALL RIGHTS RESERVED.',
    documentElement: { textContent: 'Copyright KERIS. ALL RIGHTS RESERVED.' },
  };
  const parsed = extractPaperMetadata(
    doc as unknown as Document,
    'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1',
  );
  assert.equal(parsed.titleMain, '');
  assert.deepEqual(parsed.authors, []);
  const copyPolluted = parseFixtureHtml(
    `<html><head><title>논문 제목 예시</title><meta name="copyright" content="한국학술재단"></head><body>2025</body></html>`,
    'https://www.dbpia.co.kr/journal/articleDetail?nodeId=1',
  );
  assert.deepEqual(copyPolluted.authors, []);
});

it('dCollection service title is not accepted as paper metadata', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head><title>dCollection 디지털 학술정보 유통시스템</title></head>
    <body>Copyright 2026 dCollection 디지털 학술정보 유통시스템</body>
    </html>
  `,
    'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568',
  );

  assert.equal(actual.source, 'dCollection');
  assert.equal(actual.titleMain, '');
  assert.deepEqual(actual.authors, []);
});

const dcollectionDetailHtml = `
  <!doctype html>
  <html lang="ko">
  <head><title>dCollection 디지털 학술정보 유통시스템</title></head>
  <body>
    <div class="bookBriefInfo">
      <div class="titArea">
        <h3 class="bookTit">경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징</h3>
      </div>
      <ul class="related">
        <li class="writer">
          <a href="/srch/srchResultListByLink?keyword=임초롱&field=creator_all">임초롱</a>,
          <a href="/srch/srchResultListByLink?keyword=주상훈&field=creator_all">주상훈</a>
        </li>
        <li class="volume">
          <a href="/srch/srchDetail/S00000028902">문화재</a>, 2022, Vol.55 No.1, 281-304
        </li>
      </ul>
      <a class="bookBtn" href="javascript:orgView('200000611177');">원문보기</a>
    </div>
    <div class="bookDetailInfo">
      <ul class="detailArea">
        <li><span class="eleName">주제(KDC)</span><span class="eleMeta">900</span></li>
        <li><span class="eleName">발행기관</span><span class="eleMeta"><a href="#">국립문화재연구소</a></span></li>
        <li><span class="eleName">발행년도</span><span class="eleMeta">2022</span></li>
      </ul>
    </div>
  </body>
  </html>
`;

it('dCollection detail page parses book metadata instead of KDC noise', () => {
  const actual = parseFixtureHtml(
    dcollectionDetailHtml,
    'https://scholar.dcollection.net/srch/srchDetail/200000611177',
  );

  assert.equal(actual.source, 'dCollection');
  assert.deepEqual(actual.authors, ['임초롱', '주상훈']);
  assert.equal(actual.titleMain, '경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징');
  assert.equal(actual.journalName, '문화재');
  assert.equal(actual.volume, '55');
  assert.equal(actual.issue, '1');
  assert.equal(actual.publisher, '국립문화재연구소');
  assert.equal(actual.year, '2022');
  assert.equal(actual.pageFirst, '281');
  assert.equal(actual.pageLast, '304');
  assert.equal(
    filename.renderFilename(actual, filename.safeSettings()),
    '임초롱·주상훈, 2022, 「경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징」, 『문화재』 55(1), 국립문화재연구소.pdf',
  );
});

it('citation meta tags fill gaps left by heuristic extraction', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head>
      <meta name="citation_journal_title" content="한국문화연구">
      <meta name="citation_publisher" content="한국문화학회">
      <meta name="citation_publication_date" content="2023">
      <meta name="citation_volume" content="44">
      <meta name="citation_firstpage" content="1">
      <meta name="citation_lastpage" content="28">
      <meta name="citation_author" content="김철수">
      <title>갑오경장 이후 동래부의 대일 인식 변화</title>
    </head>
    <body><h1>갑오경장 이후 동래부의 대일 인식 변화</h1></body>
    </html>
  `,
    'https://www.example-journal.ac.kr/article/view?page=1',
  );

  assert.equal(actual.titleMain, '갑오경장 이후 동래부의 대일 인식 변화');
  assert.equal(actual.journalName, '한국문화연구');
  assert.equal(actual.publisher, '한국문화학회');
  assert.equal(actual.year, '2023');
  assert.equal(actual.volume, '44');
  assert.equal(actual.pageFirst, '1');
  assert.equal(actual.pageLast, '28');
  assert.deepEqual(actual.authors, ['김철수']);
});

it('year falls back to citation date before scanning body text', () => {
  const actual = parseFixtureHtml(
    `
    <!doctype html>
    <html lang="ko">
    <head><meta name="citation_publication_date" content="2019"></head>
    <body>
      <h1>유물 보존처리 사례 연구</h1>
      <p>2024년 기준 등재 논문은 1234편입니다. 조회수 2020회.</p>
    </body>
    </html>
  `,
    'https://www.koreascience.or.kr/article/JAKO201912345678.page',
  );

  assert.equal(actual.year, '2019');
});

it('title candidates prefer scoped selectors and meta over generic headings', () => {
  const html = `<!doctype html><html><head>
    <meta property="og:title" content="제철유적의 조성에 관한 연구">
    <title>논문 검색</title></head>
    <body><h1>논문 검색</h1><h2>간행물 정보</h2></body></html>`;
  const actual = parseFixtureHtml(html, 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE001');
  assert.equal(actual.titleMain, '제철유적의 조성에 관한 연구');
});

it('DBpia 메타 데이터 안내 표가 실제 발행기관을 덮지 않는다', () => {
  const html = fs.readFileSync(path.join('tests/fixtures/paper', 'dbpia-real.html'), 'utf8');
  const table =
    '<table><tr><th rowspan="4">상세 메타 데이터</th><th>발행기관 메타</th><td>발행기관 이명, 영문명, 창립연도, 홈페이지URL, 발행기관 소개</td></tr><tr><th>소속기관</th><td>선택</td></tr></table>';
  const m = parseFixtureHtml(
    html.replace('</body>', table + '</body>'),
    'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE08910892',
  );
  assert.equal(m.publisher, '대한한방내과학회');
});

it('real DBpia page extracts full citation metadata', () => {
  const html = fs.readFileSync(path.join('tests/fixtures/paper', 'dbpia-real.html'), 'utf8');
  const m = parseFixtureHtml(html, 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE08910892');

  assert.equal(m.titleMain, '미주신경성 실신 증례보고 1례');
  assert.deepEqual(m.authors, ['장재원', '노지애', '김현중', '홍정수', '배영춘', '김동진']);
  assert.equal(m.journalName, '대한한방내과학회지');
  assert.equal(m.publisher, '대한한방내과학회');
  assert.equal(m.year, '2017');
  assert.equal(m.volume, '38');
  assert.equal(m.issue, '2');
  assert.equal(m.pageFirst, '240');
  assert.equal(m.pageLast, '245');
});

it('real eArticle page extracts full citation metadata', () => {
  const html = fs.readFileSync(path.join('tests/fixtures/paper', 'earticle-real.html'), 'utf8');
  const m = parseFixtureHtml(html, 'https://www.earticle.net/Article/A335000');

  assert.equal(m.titleMain, '사물인터넷 기기 보안평가를 위한 기술요소 기반의 모델 설계 및 체크리스트 적용');
  assert.deepEqual(m.authors, ['한슬기', '김명주']);
  assert.equal(m.journalName, '융합보안논문지');
  assert.equal(m.publisher, '한국융합보안학회');
  assert.equal(m.year, '2018');
  assert.equal(m.volume, '18');
  assert.equal(m.issue, '2');
  assert.equal(m.pageFirst, '49');
  assert.equal(m.pageLast, '58');
});

it('citation export block in page HTML wins over weaker heuristics', () => {
  // KCI 상세 페이지가 BibTeX 블록을 함께 담고 있는 형태
  const html = [
    '<html><head><title>KCI 논문 상세</title></head><body>',
    '<h3>사이트 안내 문구</h3>',
    "<textarea id='BibTex'>@article{kci,",
    'author = {정태영 and 정락현},',
    'title = {충주 칠금동 제철유적의 조성},',
    'journal = {백제학보},',
    'number = {54},',
    'pages = {41--93},',
    'year = {2025}}</textarea>',
    '</body></html>',
  ].join('\n');

  const found = findCitationExportText(htmlDoc(html));
  assert.ok(found.includes('@article'));

  const meta = parseFixtureHtml(
    html,
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART001',
  );
  assert.equal(meta.titleMain, '충주 칠금동 제철유적의 조성');
  assert.deepEqual(meta.authors, ['정태영', '정락현']);
  assert.equal(meta.journalName, '백제학보');
  assert.equal(meta.issue, '54');
  assert.equal(meta.year, '2025');
});

it('thesis pages with embedded BibTeX retain full degree label (석사학위논문/박사학위논문)', () => {
  const document = htmlDoc(`<html><head><title>학위논문</title></head><body>
    <section id="thesisInfoDiv"><h3 class="title">백제 토기 연구</h3>
    <ul><li><span class="strong">저자</span> 홍길동</li>
    <li><span class="strong">학위논문사항</span> 서울대학교 일반대학원, 국사학과, 국내석사, 2025</li></ul></section>
    <textarea id="BibTex">@mastersthesis{hong2025, author={홍길동}, title={백제 토기 연구}, school={서울대학교}, year={2025}}</textarea>
  </body></html>`);
  const extracted = extractPaperMetadata(document, 'https://www.riss.kr/search/detail/DetailView.do?control_no=1');
  assert.equal(
    filename.renderFilename(extracted, filename.safeSettings(), { filename: 'a.pdf' }),
    '홍길동, 2025, 『백제 토기 연구』, 서울대학교 석사학위논문.pdf',
  );
  assert.equal(
    citation.renderFullCitation(extracted, filename.safeSettings()),
    '홍길동, 2025, 『백제 토기 연구』, 서울대학교 석사학위논문',
  );
});

it('문서가 없으면 주소만 기록한 빈 서지를 반환한다', () => {
  const metadata = extractPaperMetadata(null, 'https://example.org/article');
  assert.equal(metadata.pageUrl, 'https://example.org/article');
  assert.equal(metadata.titleMain, '');
  assert.deepEqual(metadata.authors, []);
});

it('주소를 지정하지 않으면 현재 문서 주소를 사용하고 주소가 없으면 빈 값으로 둔다', () => {
  try {
    vi.stubGlobal('location', { href: 'https://example.org/article' });
    assert.equal(extractPaperMetadata(null).pageUrl, 'https://example.org/article');
    vi.stubGlobal('location', undefined);
    assert.equal(extractPaperMetadata(null).pageUrl, '');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('잘못된 주소에서도 문서의 표준 서지는 추출한다', () => {
  const metadata = extractPaperMetadata(
    htmlDoc(
      '<meta name="citation_title" content="A Study of Pottery"><meta name="citation_author" content="Jane Doe">',
    ),
    'not a URL',
  );
  assert.equal(metadata.titleMain, 'A Study of Pottery');
  assert.deepEqual(metadata.authors, ['Jane Doe']);
});
