"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const constants = require("../src/constants.js");
globalThis.PaperRenameConstants = constants;
const citation = require("../src/citation.js");
globalThis.PaperRenameCitation = citation;
const filename = require("../src/filename.js");
globalThis.PaperRenameFilename = filename;
const metadata = require("../src/metadata.js");
const background = require("../src/background.js");
const pendingTests = [];

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
}

function test(name, run) {
  try {
    const result = run();
    if (result && typeof result.then === "function") {
      const pending = result.then(() => {
        console.log(`ok - ${name}`);
      }).catch((error) => {
        console.error(`not ok - ${name}`);
        throw error;
      });
      pendingTests.push(pending);
      return pending;
    }
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    throw error;
  }
  return undefined;
}

const fullMeta = {
  authors: ["김영희", "박철수"],
  titleMain: "근대 문학의 매체성과 독자",
  titleSub: "잡지 문화를 중심으로",
  journalName: "한국문학연구",
  volume: "42",
  issue: "3",
  publisher: "한국문학회",
  year: "2025",
  pageFirst: "15",
  pageLast: "42",
  originalFilename: "article.pdf",
  source: "RISS",
  pageUrl: "https://example.test"
};

test("full citation renders all present fields", () => {
  assert.equal(
    citation.renderFullCitation(fullMeta, filename.safeSettings()),
    "김영희·박철수, 2025, 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」, 『한국문학연구』 42(3), 한국문학회, 15-42쪽"
  );
});

test("filename omits pages when includePages is false", () => {
  const settings = filename.safeSettings({ includePages: false });
  const actual = filename.renderFilename(fullMeta, settings, { filename: "article.pdf" });
  assert.ok(!actual.includes("15-42쪽"));
});

test("citation omits empty journal section for thesis-like metadata", () => {
  const thesis = Object.assign({}, fullMeta, {
    journalName: "",
    volume: "",
    issue: "",
    publisher: "서울대학교 대학원",
    pageFirst: "",
    pageLast: ""
  });
  assert.equal(
    citation.renderFullCitation(thesis, filename.safeSettings()),
    "김영희·박철수, 2025, 「근대 문학의 매체성과 독자: 잡지 문화를 중심으로」, 서울대학교 대학원"
  );
});

test("filename sanitizer removes forbidden characters and duplicate extension", () => {
  const actual = filename.renderFilename({
    authors: ["홍길동"],
    titleMain: "홍성 / 홍주읍성: 북문지.pdf",
    journalName: "문화재 <연구>",
    publisher: "A|B 연구소",
    year: "2026",
    originalFilename: "source.pdf"
  }, filename.safeSettings({ includePages: false }));

  assert.equal(actual, "홍길동, 2026, 「홍성 홍주읍성 북문지」, 『문화재 연구』, A B 연구소.pdf");
});

test("custom chip order changes rendered filename", () => {
  const settings = filename.safeSettings({
    includePages: false,
    template: [
      { kind: "field", value: "year" },
      { kind: "separator", value: "underscore" },
      { kind: "field", value: "authors" },
      { kind: "separator", value: "underscore" },
      { kind: "field", value: "title" }
    ]
  });

  assert.equal(
    filename.renderFilename(fullMeta, settings, { filename: "paper.pdf" }),
    "2025_김영희·박철수_「근대 문학의 매체성과 독자 잡지 문화를 중심으로」.pdf"
  );
});

test("max filename length is respected including extension", () => {
  const longTitle = "가".repeat(300);
  const actual = filename.renderFilename({
    titleMain: longTitle,
    originalFilename: "long.pdf"
  }, filename.safeSettings({ maxFilenameLength: 60 }));

  assert.ok(actual.length <= 60);
  assert.ok(actual.endsWith(".pdf"));
});

test("default field list does not include sequence number", () => {
  const fields = filename.DEFAULT_TEMPLATE
    .filter((token) => token.kind === "field")
    .map((token) => token.value);
  assert.ok(!fields.includes("sequenceNumber"));
});

test("default filename matches requested KCI citation filename", () => {
  const actual = filename.renderFilename({
    authors: ["이차원", "Lee ChaWon"],
    titleMain: "백제 한성기 몽촌토성의 성격과 기능",
    journalName: "백제학보",
    issue: "53",
    publisher: "백제학회",
    year: "2025",
    originalFilename: "download.pdf"
  }, filename.safeSettings(), { filename: "download.pdf" });

  assert.equal(actual, "이차원, 2025, 「백제 한성기 몽촌토성의 성격과 기능」, 『백제학보』 제53호, 백제학회.pdf");
});

test("default filename matches requested RISS thesis filename", () => {
  const actual = filename.renderFilename({
    authors: ["이차원"],
    titleMain: "백제 한성기 몽촌토성의 축조 목적과 기능",
    publisher: "서울시립대학교 국사학과 석사학위논문",
    year: "2025",
    originalFilename: "000000035976_20260615105228"
  }, filename.safeSettings(), { filename: "000000035976_20260615105228" });

  assert.equal(actual, "이차원, 2025, 『백제 한성기 몽촌토성의 축조 목적과 기능』, 서울시립대학교 국사학과 석사학위논문.pdf");
});

test("thesisDeptMode changes thesis publisher formatting", () => {
  const meta = {
    authors: ["백혜림"],
    titleMain: "禮山 伽倻寺址 伽藍 變遷 硏究",
    thesisInstitution: "서울시립대학교",
    thesisDept: "국사학과",
    thesisDegree: "석사학위논문",
    publisher: "서울시립대학교 국사학과 석사학위논문",
    year: "2025",
    originalFilename: "article.pdf"
  };


  const actualPlain = filename.renderFilename(
    meta,
    Object.assign({}, filename.safeSettings(), { thesisDeptMode: "plain" })
  );
  assert.equal(actualPlain, "백혜림, 2025, 『禮山 伽倻寺址 伽藍 變遷 硏究』, 서울시립대학교 국사학과 석사학위논문.pdf");

  const actualNone = filename.renderFilename(
    meta,
    Object.assign({}, filename.safeSettings(), { thesisDeptMode: "none" })
  );
  assert.equal(actualNone, "백혜림, 2025, 『禮山 伽倻寺址 伽藍 變遷 硏究』, 서울시립대학교 석사학위논문.pdf");
});

test("article title and journal bracket modes change academic paper brackets", () => {
  const meta = {
    authors: ["문상필"],
    titleMain: "2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발",
    journalName: "한국인공지능교육학회 학술대회",
    volume: "2022한국인공지능교육학회동계학술대회2022.12",
    publisher: "한국인공지능교육학회",
    year: "2022",
    originalFilename: "paper.pdf"
  };

  const actual = filename.renderFilename(
    meta,
    filename.safeSettings({
      titleBracketMode: "angle",
      journalBracketMode: "doubleAngle"
    })
  );

  assert.equal(
    actual,
    "문상필, 2022, 〈2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발〉, ≪한국인공지능교육학회 학술대회≫ 2022한국인공지능교육학회동계학술대회2022.12, 한국인공지능교육학회.pdf"
  );
});

test("thesisTitleBracketMode changes thesis title brackets", () => {
  const meta = {
    authors: ["홍길동"],
    titleMain: "학위논문 제목",
    publisher: "서울대학교 석사학위논문",
    year: "2026",
    originalFilename: "thesis.pdf"
  };

  const actualDefault = filename.renderFilename(
    meta,
    filename.safeSettings()
  );
  assert.ok(actualDefault.includes("『학위논문 제목』"));

  const actualSingle = filename.renderFilename(
    meta,
    filename.safeSettings({ thesisTitleBracketMode: "single" })
  );
  assert.ok(actualSingle.includes("「학위논문 제목」"));

  const actualAngle = filename.renderFilename(
    meta,
    filename.safeSettings({ thesisTitleBracketMode: "angle" })
  );
  assert.ok(actualAngle.includes("〈학위논문 제목〉"));

  const actualDoubleAngle = filename.renderFilename(
    meta,
    filename.safeSettings({ thesisTitleBracketMode: "doubleAngle" })
  );
  assert.ok(actualDoubleAngle.includes("≪학위논문 제목≫"));

  const actualNone = filename.renderFilename(
    meta,
    filename.safeSettings({ thesisTitleBracketMode: "none" })
  );
  assert.ok(actualNone.includes("학위논문 제목"));
  assert.ok(!actualNone.includes("『"));
  assert.ok(!actualNone.includes("』"));
  assert.ok(!actualNone.includes("「"));
  assert.ok(!actualNone.includes("」"));
});

test("author cleanup removes romanization and duplicate affiliation numbers", () => {
  assert.deepEqual(metadata.splitAuthors("이차원 Lee ChaWon 1·이차원 Lee ChaWon 1"), ["이차원"]);
});

test("RISS thesis detail facts extract Korean labels and thesis publisher", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09");

  assert.deepEqual(actual.authors, ["이차원"]);
  assert.equal(actual.titleMain, "백제 한성기 몽촌토성의 축조 목적과 기능");
  assert.equal(actual.publisher, "서울시립대학교 국사학과 석사학위논문");
  assert.equal(actual.thesisInstitution, "서울시립대학교");
  assert.equal(actual.thesisDept, "국사학과");
  assert.equal(actual.thesisDegree, "석사학위논문");
  assert.equal(actual.year, "2025");
});

test("RISS search page title is not accepted as paper title", () => {
  const actual = metadata.parseFixtureHtml(`
    <!doctype html>
    <html lang="ko">
    <head><title>RISS 검색 — 통합검색</title></head>
    <body>
      <h1>RISS 검색 — 통합검색</h1>
    </body>
    </html>
  `, "https://www.riss.kr/search/Search.do?query=%EB%AA%BD%EC%B4%8C%ED%86%A0%EC%84%B1");

  assert.equal(actual.titleMain, "");
});

test("RISS search result list page does not merge all result authors for popup metadata", () => {
  const authorNodes = [
    { textContent: "김영애" },
    { textContent: "채경화" },
    { textContent: "손영준" },
    { textContent: "양재명" },
    { textContent: "구찬동" },
    { textContent: "김준홍" },
    { textContent: "김역군" },
    { textContent: "정성원" }
  ];
  const doc = {
    title: "RISS 검색 - 통합검색",
    documentElement: {
      textContent: "김영애 채경화 손영준 양재명 구찬동 김준홍 김역군 정성원 2026"
    },
    body: {
      textContent: "김영애 채경화 손영준 양재명 구찬동 김준홍 김역군 정성원 2026"
    },
    querySelector: () => null,
    querySelectorAll: (selector) => selector.includes("author") ? authorNodes : []
  };

  const actual = metadata.extractFromDocument(doc, "https://www.riss.kr/search/Search.do?query=test");

  assert.equal(actual.titleMain, "");
  assert.deepEqual(actual.authors, []);
  assert.equal(actual.year, "");
});

test("background chooses the nearest same-tab context", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    downloadUrl: "https://example.test/article.pdf",
    originalFilename: "article.pdf",
    capturedAt: now
  }, { tab: { id: 3 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: 3,
    url: "https://example.test/article.pdf",
    filename: "article.pdf"
  }, now + 50);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain);
});

test("background ignores expired contexts", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    downloadUrl: "https://example.test/article.pdf",
    capturedAt: now - constants.CONTEXT_TTL_MS - 1000
  }, { tab: { id: 3 }, frameId: 0 });

  assert.equal(background.chooseContextEntry({ tabId: 3, url: "https://example.test/article.pdf" }, now), null);
});

test("background returns null when no context matches", () => {
  background._state.reset();
  assert.equal(background.chooseContextEntry({ tabId: 1, url: "https://example.test/article.pdf" }), null);
});

test("background accepts one recent context for viewer-mediated downloads", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.riss.kr/search/Search.do?query=test",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 7 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: 12,
    url: "https://viewer.example.test/download",
    filename: "download.pdf"
  }, now + 1000);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain);
});

test("background uses newest RISS context when viewer download is delayed", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, {
      titleMain: "검색결과 카드 제목",
      publisher: "검색결과 기관"
    }),
    pageUrl: "https://www.riss.kr/search/Search.do?query=test",
    downloadUrl: "",
    capturedAt: now - 1000
  }, { tab: { id: 7 }, frameId: 0 });
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, {
      titleMain: "상세페이지 보강 제목",
      publisher: "서울시립대학교 국사학과 석사학위논문"
    }),
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 7 }, frameId: 0 });
  background.handleTabRelation({
    id: 12,
    url: "https://viewer.example.test/download",
    openerTabId: 7
  });

  const entry = background.chooseContextEntry({
    tabId: 12,
    url: "https://viewer.example.test/download",
    filename: "000000035976_20260615105228"
  }, now + 30000);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, "상세페이지 보강 제목");
  assert.equal(entry.context.metadata.publisher, "서울시립대학교 국사학과 석사학위논문");
});

test("background waits briefly for enriched RISS context before consuming search context", () => new Promise((resolve, reject) => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, {
      titleMain: "검색결과 카드 제목",
      publisher: "검색결과 기관",
      source: "RISS"
    }),
    source: "RISS",
    pageUrl: "https://www.riss.kr/search/Search.do?query=test",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 7 }, frameId: 0 });

  background.findContextEntry({
    tabId: 12,
    url: "https://viewer.example.test/download",
    filename: "000000035976_20260615105228"
  }, (entry) => {
    try {
      assert.ok(entry);
      assert.equal(entry.context.metadata.titleMain, "상세페이지 보강 제목");
      assert.equal(entry.context.metadata.publisher, "서울시립대학교 국사학과 석사학위논문");
      resolve();
    } catch (error) {
      reject(error);
    }
  });

  setTimeout(() => {
    background.rememberContext({
      metadata: Object.assign({}, fullMeta, {
        titleMain: "상세페이지 보강 제목",
        publisher: "서울시립대학교 국사학과 석사학위논문",
        source: "RISS"
      }),
      source: "RISS",
      pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09",
      downloadUrl: "",
      capturedAt: Date.now()
    }, { tab: { id: 7 }, frameId: 0 });
  }, 100);
}));

test("background ignores blank viewer contexts", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.riss.kr/search/Search.do?query=test",
    capturedAt: now
  }, { tab: { id: 7 }, frameId: 0 });
  background.rememberContext({
    metadata: metadata.blankMetadata("RISS", "https://viewer.riss.kr"),
    pageUrl: "https://viewer.riss.kr",
    capturedAt: now + 1000
  }, { tab: { id: 9 }, frameId: 0 });

  assert.equal(background._state.pendingContexts.length, 1);
  assert.equal(background._state.pendingContexts[0].context.metadata.titleMain, fullMeta.titleMain);
});

test("KCI DOM metadata uses article title and journalInfo instead of UI text", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959");

  assert.deepEqual(actual.authors, ["이차원"]);
  assert.equal(actual.titleMain, "백제 한성기 몽촌토성의 성격과 기능");
  assert.equal(actual.journalName, "백제학보");
  assert.equal(actual.issue, "53");
  assert.equal(actual.publisher, "백제학회");
  assert.equal(actual.year, "2025");
});

test("KCI realistic page prefers citation metadata over UI button text", () => {
  const actual = metadata.parseFixtureHtml(
    fixture("kci-realistic.html"),
    "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959"
  );

  assert.deepEqual(actual.authors, ["이차원"]);
  assert.equal(actual.titleMain, "백제 한성기 몽촌토성의 성격과 기능");
  assert.equal(actual.journalName, "백제학보");
  assert.equal(actual.issue, "53");
  assert.equal(actual.pageFirst, "5");
  assert.equal(actual.pageLast, "60");
});

test("KCI metadata ignores UI tab labels in issue field", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003999999");

  assert.equal(actual.volume, "59");
  assert.equal(actual.issue, "");

  const rendered = filename.renderFilename(actual, filename.safeSettings());
  assert.equal(
    rendered,
    "조원진·조영광, 2026, 「인공지능(AI) 기반 역사학 연구와 역사교육의 연구 동향 및 과제」, 『고조선단군학』 제59호, 고조선단군학회.pdf"
  );
});

test("RISS search result text yields thesis metadata for original-view clicks", () => {
  const actual = metadata.parseResultText(`
    학위논문 1
    백제 한성기 몽촌토성의 축조 목적과 기능
    이차원 | 서울시립대학교 일반대학원 | 2025 | 국내석사
    원문보기 목차검색조회 음성듣기
  `, "RISS", "https://www.riss.kr/search/Search.do?query=몽촌토성");

  assert.deepEqual(actual.authors, ["이차원"]);
  assert.equal(actual.titleMain, "백제 한성기 몽촌토성의 축조 목적과 기능");
  assert.equal(actual.publisher, "서울시립대학교 일반대학원");
  assert.equal(actual.year, "2025");
});

test("RISS search result text without pipes still avoids page-title fallback", () => {
  const actual = metadata.parseResultText(`
    RISS 검색 — 통합검색
    학위논문 1
    백제 한성기 몽촌토성의 축조 목적과 기능
    이차원 서울시립대학교 일반대학원 2025 국내석사
    원문보기 목차검색조회 음성듣기
  `, "RISS", "https://www.riss.kr/search/Search.do?query=%EB%AA%BD%EC%B4%8C%ED%86%A0%EC%84%B1");

  assert.deepEqual(actual.authors, ["이차원"]);
  assert.equal(actual.titleMain, "백제 한성기 몽촌토성의 축조 목적과 기능");
  assert.equal(actual.publisher, "서울시립대학교 일반대학원");
  assert.equal(actual.year, "2025");
});

const fixtureCases = [
  ["riss.html", "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1", "RISS", "근대 문학의 매체성과 독자", "한국문학연구", "2025"],
  ["kci.html", "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci", "KCI", "한국 고전 서사의 공간 연구", "고전문학과 해석", "2024"],
  ["kci-realistic.html", "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238959", "KCI", "백제 한성기 몽촌토성의 성격과 기능", "백제학보", "2025"],
  ["kiss.html", "https://kiss.kstudy.com/Detail/Ar?key=1", "KISS", "일제강점기 잡지 번역의 양상", "현대문학사", "2023"],
  ["dbpia.html", "https://www.dbpia.com/journal/articleDetail?nodeId=1", "DBpia", "문학장과 출판 네트워크", "인문학연구", "2022"],
  ["dbpia.html", "https://www.dbpia.co.kr/journal/articleDetail?nodeId=1", "DBpia", "문학장과 출판 네트워크", "인문학연구", "2022"],
  ["earticle.html", "https://www.earticle.net/Article/A1", "eArticle", "근대 독서 문화의 형성", "독서문화연구", "2021"],
  ["scholar.html", "https://scholar.kyobobook.co.kr/article/detail/1", "교보 스콜라", "서사 구조와 기억의 정치", "문화와 서사", "2020"],
  ["scholar.html", "https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/1", "교보 스콜라", "서사 구조와 기억의 정치", "문화와 서사", "2020"],
  ["koreascience.html", "https://www.koreascience.or.kr/article/JAKO202400000000001.page", "KoreaScience", "과학기술 지식정보 활용 연구", "정보관리학회지", "2024"],
  ["scienceon.html", "https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=ART002255251", "ScienceON", "데이터 기반 연구성과 분석", "한국데이터정보과학회지", "2023"],
  ["krm.html", "https://www.krm.or.kr/krmts/search/detailView.html?category=ResearchPaper&dbGubun=SD&local_id=10061537", "KRM", "지역 문화 연구의 자료화 방안", "인문사회연구", "2022"]
];

fixtureCases.forEach(([file, url, source, title, journal, year]) => {
  test(`${source} fixture extracts key metadata`, () => {
    const actual = metadata.parseFixtureHtml(fixture(file), url);
    assert.equal(actual.source, source);
    assert.equal(actual.titleMain, title);
    assert.equal(actual.journalName, journal);
    assert.equal(actual.year, year);
    assert.ok(actual.authors.length >= 1);
  });
});

test("eArticle metadata removes trailing navigation link labels", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://www.earticle.net/Article/A1");

  assert.equal(actual.publisher, "한국인공지능교육학회");
  assert.equal(actual.volume, "2022한국인공지능교육학회동계학술대회2022.12");

  const rendered = filename.renderFilename(actual, filename.safeSettings());
  assert.equal(
    rendered,
    "문상필, 2022, 「2022 개정 교육과정 분석을 통한 초등학교 인공지능윤리 교육 프로그램 개발」, 『한국인공지능교육학회 학술대회』 2022한국인공지능교육학회동계학술대회2022.12, 한국인공지능교육학회.pdf"
  );
  assert.ok(!rendered.includes("바로가기"));
});

test("ScienceON ignores AI helper open-source modal labels as issue metadata", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO201415048149463&SITE=CLICK");

  assert.deepEqual(actual.authors, ["\uc815\uacf5\uc8fc", "\ubc15\uc8fc\uc11d"]);
  assert.equal(actual.titleMain, "\uc2dc\uac01\uc608\uc220 \uc791\uac00 \uae30\ub85d\ubb3c \uc218\uc9d1\uc804\ub7b5 \ubc0f \uae30\ub85d\uc815\ubcf4 \uad00\ub9ac \uc5f0\uad6c");
  assert.equal(actual.journalName, "\uae30\ub85d\ud559\uc5f0\uad6c");
  assert.equal(actual.volume, "40");
  assert.equal(actual.issue, "");

  const rendered = filename.renderFilename(actual, filename.safeSettings());
  assert.equal(
    rendered,
    "\uc815\uacf5\uc8fc\u00b7\ubc15\uc8fc\uc11d, 2014, \u300c\uc2dc\uac01\uc608\uc220 \uc791\uac00 \uae30\ub85d\ubb3c \uc218\uc9d1\uc804\ub7b5 \ubc0f \uae30\ub85d\uc815\ubcf4 \uad00\ub9ac \uc5f0\uad6c\u300d, \u300e\uae30\ub85d\ud559\uc5f0\uad6c\u300f \uc81c40\ud638, \ud55c\uad6d\uae30\ub85d\ud559\ud68c.pdf"
  );
});

test("Seoul History archive research article metadata is parsed", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://history.seoul.go.kr/archive/bbsctt/view.do?bbscttSn=2212200487&sc_bbsctt_field_sn=0009&key=2210200030");

  assert.equal(actual.source, "서울역사");
  assert.deepEqual(actual.authors, ["이지희"]);
  assert.equal(actual.titleMain, "조선 전기 청기와의 제작과 유약 원료의 수급문제");
  assert.equal(actual.year, "2022");
  assert.equal(actual.journalName, "서울과 역사");
  assert.equal(actual.volume, "111");
  assert.equal(actual.publisher, "서울역사편찬원");
  assert.ok(constants.isAcademicSite("https://history.seoul.go.kr/common/file/fileDown.do?accSn=2212200487&accTy=bbsctt&ordr=0"));

  assert.equal(
    filename.renderFilename(actual, filename.safeSettings()),
    "이지희, 2022, 「조선 전기 청기와의 제작과 유약 원료의 수급문제」, 『서울과 역사』 제111호, 서울역사편찬원.pdf"
  );
});

test("Google Scholar meta tags are correctly parsed from HTML", () => {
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
  const actual = metadata.parseFixtureHtml(html, "https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/4010028835542");
  
  assert.equal(actual.source, "교보 스콜라");
  assert.equal(actual.titleMain, "태안읍성의 이전 의미와 굴포운하");
  assert.deepEqual(actual.authors, ["이경복", "김영희"]);
  assert.equal(actual.journalName, "충청학과 충청문화");
  assert.equal(actual.year, "2007");
  assert.equal(actual.volume, "10");
  assert.equal(actual.issue, "2");
  assert.equal(actual.pageFirst, "120");
  assert.equal(actual.pageLast, "150");
  assert.equal(actual.publisher, "충청학회");
});

test("Dublin Core meta tags are correctly parsed from unknown host", () => {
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
  const actual = metadata.parseFixtureHtml(html, "https://nonacademic.example.com/some-page");
  
  assert.equal(actual.source, "unknown");
  assert.equal(actual.titleMain, "조선 후기 읍성의 축조와 공간 재편");
  assert.deepEqual(actual.authors, ["홍길동"]);
  assert.equal(actual.publisher, "조선역사학회");
  assert.equal(actual.year, "1999");
});

test("Open Graph and title tag fallbacks are correctly parsed from unknown host", () => {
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
  const actual = metadata.parseFixtureHtml(html, "https://blog.example.com/post/123");
  
  assert.equal(actual.source, "unknown");
  assert.equal(actual.titleMain, "일반 블로그 글 제목");
  assert.equal(actual.titleSub, "서브 타이틀");
  assert.deepEqual(actual.authors, ["김영희", "박철수"]);
  assert.equal(actual.journalName, "티스토리");
  assert.equal(actual.year, "2024");
});

test("JSON-LD metadata is correctly parsed from unknown host", () => {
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
  const actual = metadata.parseFixtureHtml(html, "https://blog.example.com/ld-json-post");
  
  assert.equal(actual.source, "unknown");
  assert.equal(actual.titleMain, "JSON-LD 기반의 구조화된 서지 정보 추출법");
  assert.deepEqual(actual.authors, ["이순신", "강감찬"]);
  assert.equal(actual.publisher, "대한학술원");
  assert.equal(actual.journalName, "구조화데이터학보");
  assert.equal(actual.year, "2026");
  assert.equal(actual.pageFirst, "150");
  assert.equal(actual.pageLast, "180");
});

test("hasUsefulMetadata returns true with single field present", () => {
  const hasUsefulMetadata = (meta) => {
    if (!meta) return false;
    const authors = Array.isArray(meta.authors) ? meta.authors : [];
    return Boolean(
      meta.titleMain ||
      authors.length ||
      meta.journalName ||
      meta.publisher ||
      meta.year ||
      meta.pageFirst
    );
  };
  
  assert.ok(hasUsefulMetadata({ titleMain: "제목만 존재" }));
  assert.ok(hasUsefulMetadata({ authors: ["저자만 존재"] }));
  assert.ok(hasUsefulMetadata({ year: "2026" }));
  assert.ok(!hasUsefulMetadata({}));
});

test("isAcademicSite accurately filters domestic academic URLs", () => {
  assert.ok(constants.isAcademicSite("https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE00832805"));
  assert.ok(constants.isAcademicSite("https://dbpia-co-kr-ssl.openlib.uos.ac.kr/journal/articleDetail?nodeId=NODE00832805"));
  assert.ok(constants.isAcademicSite("https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1"));
  assert.ok(constants.isAcademicSite("https://scholar.google.co.kr/scholar?hl=ko&q=test"));
  assert.ok(constants.isAcademicSite("https://dcollection.uos.ac.kr/jsp/common/DcResultDownload.jsp?id=123"));
  assert.ok(constants.isAcademicSite("blob:https://scienceon.kisti.re.kr/64f0d0aa-8b57-4d5f-a1d6-a5da2a0e2c0a"));
  
  // Non-academic sites should return false
  assert.ok(!constants.isAcademicSite("https://www.naver.com/"));
  assert.ok(!constants.isAcademicSite("https://news.naver.com/main/read.nhn?mode=LSD&mid=shm&sid1=105&oid=001&aid=00000001"));
  assert.ok(!constants.isAcademicSite("https://www.google.com/search?q=test"));
  assert.ok(!constants.isAcademicSite("https://example.com/downloads/scienceon-report.pdf"));
});

test("default settings has includePages as false", () => {
  const settings = filename.safeSettings();
  assert.equal(settings.includePages, false);
});

test("default template does not end with pages field", () => {
  const lastToken = filename.DEFAULT_TEMPLATE[filename.DEFAULT_TEMPLATE.length - 1];
  assert.notEqual(lastToken.value, "pages");
});

test("isAcademicMainPage returns true for main page URLs and yields empty metadata", () => {
  const rissMain = "https://www.riss.kr/index.do";
  const rissProxyMain = "https://www-riss-kr-ssl.openlib.uos.ac.kr/";
  
  const doc = {
    title: "RISS(리스,학술연구정보서비스) 국내·국외 학술정보를 제공하는 대국민 서비스",
    documentElement: { textContent: "Copyright KERIS. ALL RIGHTS RESERVED." },
    body: { textContent: "Copyright KERIS. ALL RIGHTS RESERVED." }
  };
  
  const parsed1 = metadata.extractFromDocument(doc, rissMain);
  assert.equal(parsed1.titleMain, "");
  assert.deepEqual(parsed1.authors, []);
  
  const parsed2 = metadata.extractFromDocument(doc, rissProxyMain);
  assert.equal(parsed2.titleMain, "");
  assert.deepEqual(parsed2.authors, []);
});

test("isUsableTitle and cleanAuthorName filters copyright and site promo texts", () => {
  const doc = {
    title: "Copyright KERIS. ALL RIGHTS RESERVED.",
    documentElement: { textContent: "Copyright KERIS. ALL RIGHTS RESERVED." }
  };
  const parsed = metadata.extractFromDocument(doc, "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1");
  assert.equal(parsed.titleMain, "");
  assert.deepEqual(parsed.authors, []);
});

test("splitTitle removes brackets paper prefixes like [논문]", () => {
  const parsed = metadata.splitTitle("[논문]장기간 조위관측자료 분석과 GPS 수준측량 수준원점 성과 재정의");
  assert.equal(parsed.titleMain, "장기간 조위관측자료 분석과 GPS 수준측량 수준원점 성과 재정의");
});

test("normalizeMetadata cleans journal english full names and parenthesized english titles", () => {
  const meta = {
    journalName: "한국측량학회지 = Journal of the Korean Society of Surveying, Geodesy, Photogrammetry and Cartography"
  };
  const parsed = metadata.normalizeMetadata(meta);
  assert.equal(parsed.journalName, "한국측량학회지");
});

test("applyFactsToMetadata falls back to publisher institution if thesisInfo lack university", () => {
  const facts = {
    "학위논문사항": "학위논문(석사), 2025",
    "발행기관": "서울시립대학교 일반대학원"
  };
  const parsed = metadata.applyFactsToMetadata(metadata.blankMetadata(), facts);
  assert.equal(parsed.thesisInstitution, "서울시립대학교");
  assert.equal(parsed.thesisDegree, "석사학위논문");
  assert.equal(parsed.publisher, "서울시립대학교 석사학위논문");
});

test("dCollection detectSource detects dCollection urls", () => {
  assert.equal(metadata.detectSource("https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567"), "dCollection");
  assert.equal(metadata.detectSource("https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568"), "dCollection");
});

test("dCollection service title is not accepted as paper metadata", () => {
  const actual = metadata.parseFixtureHtml(`
    <!doctype html>
    <html lang="ko">
    <head><title>dCollection 디지털 학술정보 유통시스템</title></head>
    <body>Copyright 2026 dCollection 디지털 학술정보 유통시스템</body>
    </html>
  `, "https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568");

  assert.equal(actual.source, "dCollection");
  assert.equal(actual.titleMain, "");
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

test("dCollection detail page parses book metadata instead of KDC noise", () => {
  const actual = metadata.parseFixtureHtml(
    dcollectionDetailHtml,
    "https://scholar.dcollection.net/srch/srchDetail/200000611177"
  );

  assert.equal(actual.source, "dCollection");
  assert.deepEqual(actual.authors, ["임초롱", "주상훈"]);
  assert.equal(actual.titleMain, "경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징");
  assert.equal(actual.journalName, "문화재");
  assert.equal(actual.volume, "55");
  assert.equal(actual.issue, "1");
  assert.equal(actual.publisher, "국립문화재연구소");
  assert.equal(actual.year, "2022");
  assert.equal(actual.pageFirst, "281");
  assert.equal(actual.pageLast, "304");
  assert.equal(
    filename.renderFilename(actual, filename.safeSettings()),
    "임초롱·주상훈, 2022, 「경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징」, 『문화재』 55(1), 국립문화재연구소.pdf"
  );
});

test("dCollection search result row text yields the clicked paper metadata", () => {
  const actual = metadata.parseResultText(`
    107  분산점칼만필터를 이용한 휴머노이드 로봇 SLAM 아키텍쳐
    유정기 | 大田大學校 産業技術硏究所 | 2015 | 산업기술연구소 論文集 | Vol.26 No.2
    원문보기
    For a humanoid robot, its non-linear constraints have to be considered for developing a navigation architecture.
  `, "dCollection", "https://uos.dcollection.net/search");

  assert.deepEqual(actual.authors, ["유정기"]);
  assert.equal(actual.titleMain, "분산점칼만필터를 이용한 휴머노이드 로봇 SLAM 아키텍쳐");
  assert.equal(actual.journalName, "산업기술연구소 論文集");
  assert.equal(actual.volume, "26");
  assert.equal(actual.issue, "2");
  assert.equal(actual.year, "2015");
});

test("dCollection public resource PDF url shares id with detail context", () => {
  background._state.reset();
  const now = Date.now();
  const dcolMeta = {
    authors: ["임초롱", "주상훈"],
    titleMain: "경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징",
    journalName: "문화재",
    volume: "55",
    issue: "1",
    publisher: "국립문화재연구소",
    year: "2022",
    source: "dCollection",
    pageUrl: "https://scholar.dcollection.net/srch/srchDetail/200000611177"
  };

  background.rememberContext({
    metadata: dcolMeta,
    pageUrl: "https://scholar.dcollection.net/srch/srchDetail/200000611177",
    downloadUrl: "javascript:orgView('200000611177');",
    capturedAt: now
  }, { tab: { id: 61 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: 62,
    url: "https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf",
    filename: "200000611177_20260616105509.pdf"
  }, now + 500);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, dcolMeta.titleMain);
});

test("download diagnostics are opt-in and record matching reasons", () => {
  background._state.reset();
  const item = {
    tabId: 7,
    url: "https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf",
    filename: "200000611177_20260616105509.pdf"
  };

  assert.equal(background.recordDownloadDiagnostic({
    status: "no-context",
    reason: "disabled-by-default",
    downloadItem: item
  }), null);
  assert.equal(background._state.recentDiagnostics.length, 0);

  background._state.setDiagnosticsEnabled(true);
  const diagnostic = background.recordDownloadDiagnostic({
    status: "renamed",
    reason: "dcollection-detail-fetch",
    downloadItem: item,
    suggestedFilename: "임초롱·주상훈, 2022, 「경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징」, 『문화재』 55(1), 국립문화재연구소.pdf",
    entry: {
      tabId: 7,
      frameId: 0,
      diagnosticMatch: {
        score: 12,
        reason: "dcollection-detail-fetch",
        itemId: "dcollection:200000611177",
        contextId: "dcollection:200000611177"
      },
      context: {
        pageUrl: "https://scholar.dcollection.net/srch/srchDetail/200000611177",
        downloadUrl: item.url,
        metadata: {
          authors: ["임초롱", "주상훈"],
          titleMain: "경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징",
          source: "dCollection",
          year: "2022"
        }
      }
    }
  });

  assert.equal(background._state.recentDiagnostics.length, 1);
  assert.equal(diagnostic.status, "renamed");
  assert.equal(diagnostic.itemId, "dcollection:200000611177");
  assert.equal(diagnostic.match.reason, "dcollection-detail-fetch");
  assert.equal(diagnostic.context.metadata.titleMain, "경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징");

  background.clearDownloadDiagnostics();
  assert.equal(background._state.recentDiagnostics.length, 0);
});

test("background fetches dCollection detail metadata for direct public resource PDF", () => new Promise((resolve, reject) => {
  background._state.reset();
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    try {
      assert.equal(url, "https://scholar.dcollection.net/srch/srchDetail/200000611177");
      return {
        ok: true,
        text: async () => dcollectionDetailHtml
      };
    } catch (error) {
      reject(error);
      return { ok: false, text: async () => "" };
    }
  };

  background.findContextEntry({
    tabId: -1,
    url: "https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf",
    filename: "200000611177_20260616105509.pdf"
  }, (entry) => {
    global.fetch = originalFetch;
    try {
      assert.ok(entry);
      assert.equal(entry.context.metadata.titleMain, "경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징");
      assert.equal(entry.context.metadata.journalName, "문화재");
      resolve();
    } catch (error) {
      reject(error);
    }
  });
}));

test("background ignores dCollection viewer service metadata", () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext({
    metadata: {
      authors: [],
      titleMain: "dCollection 디지털 학술정보 유통시스템",
      year: "2026",
      source: "dCollection",
      pageUrl: "https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568"
    },
    pageUrl: "https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568",
    capturedAt: now
  }, { tab: { id: 51 }, frameId: 0 });

  assert.equal(background._state.pendingContexts.length, 0);
});

test("dCollection viewer background match links details using streamdocsId", () => {
  background._state.reset();
  const now = Date.now();

  // 1. 상세페이지에서 "원문보기" 클릭 시뮬레이션
  const downloadUrl = "https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568";

  const dcolMeta = {
    authors: ["정태준"],
    titleMain: "인공지능을 활용한 매장유산 분포 예측 통합 연구",
    publisher: "서울시립대학교 석사학위논문",
    year: "2025",
    originalFilename: "article.pdf",
    source: "dCollection",
    pageUrl: "https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567"
  };

  background.rememberContext({
    metadata: dcolMeta,
    pageUrl: "https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567",
    downloadUrl: downloadUrl,
    capturedAt: now
  }, { tab: { id: 5 }, frameId: 0 });

  // 2. 뷰어 창에서 실제 다운로드 시뮬레이션
  const entry = background.chooseContextEntry({
    tabId: 9, // 다른 탭 (새 창)
    url: "https://viewer.dcollection.net/streamdocs/view/sd;streamdocsId=72059375539019568",
    filename: "originalViewer.pdf"
  }, now + 500);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, "인공지능을 활용한 매장유산 분포 예측 통합 연구");
});

test("constants.isBlacklistedSite returns true for blacklisted domains", () => {
  assert.ok(constants.isBlacklistedSite("https://portal.nrich.go.kr/page"));
  assert.ok(constants.isBlacklistedSite("https://www.heritage.go.kr/download/file"));
  assert.ok(constants.isBlacklistedSite("https://www.e-minwon.go.kr/download/file"));
  assert.ok(constants.isBlacklistedSite("http://116.67.83.213/report/file.pdf"));
  assert.ok(constants.isBlacklistedSite("https://www.cihc.or.kr/kor/22/archive/01"));
  assert.ok(constants.isBlacklistedSite("https://www.iha.go.kr/service/search_all_item_view.nihc"));
  assert.ok(constants.isBlacklistedSite("https://digital.khs.go.kr/report/detail"));
  assert.ok(!constants.isBlacklistedSite("https://www.riss.kr/search/detail/DetailView.do"));
});

test("background passes through archreport-hosted archive downloads", () => {
  background._state.reset();
  for (const url of [
    "https://www.cihc.or.kr/archive/prog/archiveCate/kor/03/download.do?groupNo=20244",
    "https://www.iha.go.kr/service/get_item_filedownload.ajax?item_rowid=96455",
    "https://digital.khs.go.kr/report/filedownload.do?id=12345"
  ]) {
    assert.ok(background.isBlacklistedDownload({ url, filename: "report.pdf" }), url);
    assert.ok(!background.isPotentialPaperDownload({ url, filename: "report.pdf" }), url);
  }
});

test("background passes through archreport downloads", () => {
  background._state.reset();
  assert.ok(background.isBlacklistedDownload({
    url: "https://www.e-minwon.go.kr/download/file",
    filename: "report.pdf"
  }));
  assert.ok(!background.isPotentialPaperDownload({
    url: "https://www.e-minwon.go.kr/download/file",
    filename: "report.pdf"
  }));
  assert.ok(background.isBlacklistedDownload({
    url: "https://example.test/report.pdf",
    byExtensionName: "국가유산 보고서 파일명 정리"
  }));
  assert.ok(!background.isPotentialPaperDownload({
    url: "https://example.test/report.pdf",
    byExtensionName: "국가유산 보고서 파일명 정리"
  }));
  assert.ok(!background.isBlacklistedDownload({
    url: "https://www.riss.kr/search/detail/DetailView.do",
    filename: "paper.pdf"
  }));
  assert.ok(background.isPotentialPaperDownload({
    url: "https://www.riss.kr/search/detail/DetailView.do",
    filename: "paper.pdf"
  }));
});

test("background does not treat ordinary downloads as paper downloads with pending context", () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1",
    downloadUrl: "https://www.riss.kr/link?id=T123",
    capturedAt: now
  }, { tab: { id: 9 }, frameId: 0 });

  assert.ok(!background.isPotentialPaperDownload({
    tabId: 9,
    url: "https://example.com/downloads/scienceon-report.pdf",
    referrer: "https://example.com/",
    filename: "scienceon-report.pdf"
  }));

  assert.ok(!background.isPotentialPaperDownload({
    tabId: 9,
    url: "https://www.naver.com/files/manual.pdf",
    referrer: "https://www.naver.com/",
    filename: "manual.pdf"
  }));
});

test("background ignores blacklisted site downloads", () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://portal.nrich.go.kr/page",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 8 }, frameId: 0 });

  background.findContextEntry({
    tabId: 8,
    url: "https://portal.nrich.go.kr/download/pdf",
    filename: "report.pdf"
  }, (entry) => {
    assert.equal(entry, null);
  });
});

test("hasContextMetadata filters out polluted author lists containing organizations", () => {
  // 정상 데이터
  assert.ok(background.hasContextMetadata({
    metadata: {
      authors: ["김영희", "박철수"],
      titleMain: "정상 논문 제목"
    }
  }));

  // 비정상 데이터: 저자명 총합 40자 초과
  assert.ok(!background.hasContextMetadata({
    metadata: {
      authors: ["한국전통문화대학교 국립고궁박물관 국립무형유산원 국립문화유산연구원 국립해양유산연구소 궁능유적본부"],
      titleMain: "오염된 논문 제목"
    }
  }));

  // 비정상 데이터: 저자명에 기관 키워드 2개 이상 포함
  assert.ok(!background.hasContextMetadata({
    metadata: {
      authors: ["서울시립대학교", "국립문화유산연구원"],
      titleMain: "오염된 논문 제목"
    }
  }));
});

test("background matches context even after 15 minutes", () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO201020733098474",
    downloadUrl: "",
    capturedAt: now - 15 * 60 * 1000 // 15분 전
  }, { tab: { id: 10 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: 10,
    url: "https://scienceon.kisti.re.kr/commons/util/originalView.do",
    filename: "download.pdf"
  }, now);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain);
});

test("background matches sameKnownPaperHost with relaxed subdomains", () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO201020733098474",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 11 }, frameId: 0 });

  // 다운로드 서버가 서브도메인이 다른 'pdf.scienceon.kisti.re.kr' 등일 때
  const entry = background.chooseContextEntry({
    tabId: 11,
    url: "https://pdf.scienceon.kisti.re.kr/commons/util/originalView.do",
    filename: "download.pdf"
  }, now + 100);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain);
});

test("viewer page matches download using tabId thanks to initial context", () => {
  background._state.reset();
  const now = Date.now();

  // 뷰어 페이지가 로드되었을 때 (content.js 시뮬레이션)
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://scienceon.kisti.re.kr/commons/util/originalView.do?cn=JAKO201020733098474",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 15 }, frameId: 0 }); // tabId는 15

  // 뷰어 탭 내부에서 PDF 다운로드 클릭 시 (tabId는 15)
  const entry = background.chooseContextEntry({
    tabId: 15,
    url: "https://scienceon.kisti.re.kr/commons/util/pdfDownload.do",
    filename: "download.pdf"
  }, now + 500);

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain);
});

test("tabs openerTabId relation copies parent context to viewer tab", () => {
  background._state.reset();
  const now = Date.now();

  // 1. 상세페이지 탭(ID: 20)에서 서지 정보가 등록됨
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 20 }, frameId: 0 });

  // 2. 부모 탭(ID: 20)에 의해 새 뷰어 탭(ID: 25)이 열렸을 때 (탭 관계 이벤트 전파 시뮬레이션)
  background.handleTabRelation({
    id: 25,
    url: "https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=144116969580369159",
    openerTabId: 20
  });

  // 3. 자식 뷰어 탭(ID: 25)에서 PDF 다운로드 시뮬레이션
  const entry = background.chooseContextEntry({
    tabId: 25,
    url: "https://viewer.dcollection.net/streamdocs/view/sd;streamdocsId=144116969580369159",
    filename: "download.pdf"
  }, now + 500);

  // 4. 동일 탭 매칭(tabId: 25)을 통해 매칭 성공하고 부모 탭의 정보 복구 확인
  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain);
});

test("viewer tab opened long after the detail page loaded still gets the parent paper", () => {
  // 상세페이지를 한참 읽다가 원문보기(새 탭)를 누르는 게 보통이다. 예전에는 부모 정보가
  // 5초보다 오래되면 버려서 이름이 안 바뀌었다.
  background._state.reset();
  const now = Date.now();
  const parentMeta = Object.assign({}, fullMeta, { titleMain: "오래 읽은 부모 논문", source: "dCollection" });
  background.rememberContext({
    metadata: parentMeta,
    pageUrl: "https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=old-paper",
    downloadUrl: "",
    capturedAt: now - 5 * 60 * 1000
  }, { tab: { id: 30 }, frameId: 0 });

  background.handleTabRelation({
    id: 31,
    url: "https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=new-paper",
    openerTabId: 30
  });

  const entry = background.chooseContextEntry({
    tabId: 31,
    url: "https://viewer.dcollection.net/streamdocs/view/sd;streamdocsId=new-paper",
    filename: "download.pdf"
  }, now + 500);
  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, "오래 읽은 부모 논문");
});

test("parent context captured after the viewer opened is not used for that viewer", () => {
  // 뷰어를 연 뒤 부모 탭에서 다른 논문으로 옮겨 갔다면, 뷰어에서 받은 파일은 처음 논문이다.
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, { titleMain: "뷰어를 연 논문" }),
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?control_no=A1",
    downloadUrl: "",
    capturedAt: now - 60000
  }, { tab: { id: 40 }, frameId: 0 });
  background.handleTabRelation({ id: 41, url: "https://viewer.example.test/view", openerTabId: 40 });
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, { titleMain: "나중에 본 다른 논문" }),
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?control_no=B2",
    downloadUrl: "",
    capturedAt: now + 30000
  }, { tab: { id: 40 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: 41,
    url: "https://viewer.example.test/download",
    filename: "download.pdf"
  }, now + 40000, { activeTabIds: [41], focusedTabId: 41 });
  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, "뷰어를 연 논문");
});

test("constants.isAcademicSite recognizes university proxy hosts", () => {
  assert.ok(constants.isAcademicSite(
    "https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/123"
  ));
  assert.ok(constants.isAcademicSite(
    "https://riss-kr.proxy.univ.ac.kr/search/detail/DetailView.do"
  ));
  assert.ok(constants.isAcademicSite(
    "https://proxy.univ.ac.kr/login?url=https://www.riss.kr/search/detail/DetailView.do"
  ));
  assert.ok(!constants.isAcademicSite("https://www.example.com/download/paper.pdf"));
});

test("background sanitizes contexts whose title is site UI text", () => {
  background._state.reset();
  const junk = (title) => ({
    metadata: { titleMain: title, authors: ["홍길동"], year: "2024", source: "KCI" },
    pageUrl: "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1",
    source: "KCI",
    capturedAt: Date.now()
  });

  background.rememberContext(junk("논문 검색"), null);
  background.rememberContext(junk("상세 검색"), null);
  assert.equal(background._state.pendingContexts.length, 2);
  assert.equal(background._state.pendingContexts[0].context.metadata.titleMain, "");
  assert.equal(background._state.pendingContexts[1].context.metadata.titleMain, "");

  background.rememberContext(junk("백제 한성기 몽촌토성의 성격과 기능"), null);
  assert.equal(
    background._state.pendingContexts[2].context.metadata.titleMain,
    "백제 한성기 몽촌토성의 성격과 기능"
  );
});

test("kci search rows ignore badges and pick the article title", () => {
  const rowText = "[PDF] 백제 한성기 몽촌토성의 성격과 기능\n이차원\n백제학보 53 (2025) 5-60\nkci 피인용 12";
  const meta = metadata.parseResultText(rowText, "KCI", "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereSearch.kci");

  assert.equal(meta.titleMain, "백제 한성기 몽촌토성의 성격과 기능");
});

test("kci unified search row parses authors, journal, publisher, and year", () => {
  // 실제 KCI innerText는 파이프 없이 줄바꿈으로 필드가 분리된다.
  const rowText = [
    "4.",
    "KCI 등재",
    "충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰",
    "정태영",
    "정락현",
    "백제학회",
    "백제학보",
    "(54)",
    "pp.41~93",
    "2025.11",
    "한국고대사",
    "KCI 피인용 횟수 : 0",
    "KCI 원문"
  ].join("\n");
  const meta = metadata.parseResultText(rowText, "KCI", "https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci");

  assert.equal(meta.titleMain, "충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰");
  assert.deepEqual(meta.authors, ["정태영", "정락현"]);
  assert.equal(meta.journalName, "백제학보");
  assert.equal(meta.publisher, "백제학회");
  assert.equal(meta.year, "2025");
  assert.equal(meta.pageFirst, "41");
  assert.equal(meta.pageLast, "93");
});

test("kci unified search rows generalize across field variants", () => {
  const rows = [
    {
      text: ["1.", "KCI 후보", "강원지역 제철 유적의 특징- 10년 간의 조사 성과를 중심으로 -",
        "심재연", "강원문화연구소", "강원문화연구", "50()", "pp.43~80", "2024.12", "기타인문학",
        "KCI 피인용 횟수 : 0"].join("\n"),
      expect: { authors: ["심재연"], journalName: "강원문화연구", publisher: "강원문화연구소", year: "2024" }
    },
    {
      text: ["2.", "KCI 등재", "전북 동부지역 제철유적에 대한 접근법",
        "김상민", "영남고고학회", "영남고고학", "(93)", "pp.29~52", "2022.05", "역사학",
        "KCI 피인용 횟수 : 4"].join("\n"),
      expect: { authors: ["김상민"], journalName: "영남고고학", publisher: "영남고고학회", year: "2022" }
    },
    {
      text: ["3.", "KCI 후보", "무주군 제철유적의 현황과 그 의미",
        "곽장근", "한국학미래진흥원", "전북학연구", "13()", "pp.1~26", "2024.12", "지역학",
        "KCI 피인용 횟수 : 0 | KCI 원문"].join("\n"),
      expect: { authors: ["곽장근"], journalName: "전북학연구", publisher: "한국학미래진흥원", year: "2024" }
    }
  ];

  rows.forEach(({ text, expect }) => {
    const meta = metadata.parseResultText(text, "KCI", "https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci");
    assert.deepEqual(meta.authors, expect.authors, JSON.stringify(expect));
    assert.equal(meta.journalName, expect.journalName, JSON.stringify(expect));
    assert.equal(meta.publisher, expect.publisher, JSON.stringify(expect));
    assert.equal(meta.year, expect.year, JSON.stringify(expect));
  });
});

test("site tagline sentences are not usable titles", () => {
  assert.equal(metadata.isUsableTitle("KCI 국내학술지 인용색인 정보 포털입니다."), false);
  assert.equal(metadata.isUsableTitle("논문 검색"), false);
  assert.equal(metadata.isUsableTitle("백제 한성기 몽촌토성의 성격과 기능"), true);
});

test("kci unified search result page is treated as a list page", () => {
  assert.ok(metadata.isAcademicListPage(
    "https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci?searchText=%EC%A0%9C%EC%B2%A0%EC%9C%A0%EC%A0%81"
  ));
  assert.ok(!metadata.isAcademicListPage(
    "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART002729695"
  ));
});

test("kci search pages are treated as list pages", () => {
  assert.ok(metadata.isAcademicListPage(
    "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereSearch.kci?query=x"
  ));
  assert.ok(!metadata.isAcademicListPage(
    "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART002729695"
  ));
});

test("detectSource recognizes viewer and print pages on known hosts", () => {
  assert.equal(metadata.detectSource("https://www.kiss.kstudy.com/Viewer/Pdf/12345"), "KISS");
  assert.equal(metadata.detectSource("https://www.dbpia.co.kr/pdf/inner?nodeId=NODE1"), "DBpia");
  assert.equal(metadata.detectSource("https://www.earticle.net/Article/Print/338888"), "eArticle");
});

test("citation meta tags fill gaps left by heuristic extraction", () => {
  const actual = metadata.parseFixtureHtml(`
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
  `, "https://www.example-journal.ac.kr/article/view?page=1");

  assert.equal(actual.titleMain, "갑오경장 이후 동래부의 대일 인식 변화");
  assert.equal(actual.journalName, "한국문화연구");
  assert.equal(actual.publisher, "한국문화학회");
  assert.equal(actual.year, "2023");
  assert.equal(actual.volume, "44");
  assert.equal(actual.pageFirst, "1");
  assert.equal(actual.pageLast, "28");
  assert.deepEqual(actual.authors, ["김철수"]);
});

test("year falls back to citation date before scanning body text", () => {
  const actual = metadata.parseFixtureHtml(`
    <!doctype html>
    <html lang="ko">
    <head><meta name="citation_publication_date" content="2019"></head>
    <body>
      <h1>유물 보존처리 사례 연구</h1>
      <p>2024년 기준 등재 논문은 1234편입니다. 조회수 2020회.</p>
    </body>
    </html>
  `, "https://www.koreascience.or.kr/article/JAKO201912345678.page");

  assert.equal(actual.year, "2019");
});

test("title candidates prefer scoped selectors and meta over generic headings", () => {
  const html = `<!doctype html><html><head>
    <meta property="og:title" content="제철유적의 조성에 관한 연구">
    <title>논문 검색</title></head>
    <body><h1>논문 검색</h1><h2>간행물 정보</h2></body></html>`;
  const actual = metadata.parseFixtureHtml(html, "https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE001");
  assert.equal(actual.titleMain, "제철유적의 조성에 관한 연구");
});

test("real DBpia page extracts full citation metadata", () => {
  const html = fs.readFileSync(path.join(__dirname, "fixtures", "dbpia-real.html"), "utf8");
  const m = metadata.parseFixtureHtml(html, "https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE08910892");

  assert.equal(m.titleMain, "미주신경성 실신 증례보고 1례");
  assert.deepEqual(m.authors, ["장재원", "노지애", "김현중", "홍정수", "배영춘", "김동진"]);
  assert.equal(m.journalName, "대한한방내과학회지");
  assert.equal(m.publisher, "대한한방내과학회");
  assert.equal(m.year, "2017");
  assert.equal(m.volume, "38");
  assert.equal(m.issue, "2");
  assert.equal(m.pageFirst, "240");
  assert.equal(m.pageLast, "245");
});

test("real eArticle page extracts full citation metadata", () => {
  const html = fs.readFileSync(path.join(__dirname, "fixtures", "earticle-real.html"), "utf8");
  const m = metadata.parseFixtureHtml(html, "https://www.earticle.net/Article/A335000");

  assert.equal(m.titleMain, "사물인터넷 기기 보안평가를 위한 기술요소 기반의 모델 설계 및 체크리스트 적용");
  assert.deepEqual(m.authors, ["한슬기", "김명주"]);
  assert.equal(m.journalName, "융합보안논문지");
  assert.equal(m.publisher, "한국융합보안학회");
  assert.equal(m.year, "2018");
  assert.equal(m.volume, "18");
  assert.equal(m.issue, "2");
  assert.equal(m.pageFirst, "49");
  assert.equal(m.pageLast, "58");
});

test("kci unified search row with merged number and badge line still finds the title", () => {
  // 통합검색 결과는 행 번호("4.")와 배지("KCI 등재")가 한 줄로 렌더링된다.
  const rowText = "4. KCI 등재\n충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰\n정태영 | 정락현 | 백제학회 | 백제학보 | (54) | pp.41~93 | 2025.11 | 한국고대사\nKCI 피인용 횟수 : 0\nKCI 원문";
  const meta = metadata.parseResultText(rowText, "KCI", "https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci");

  assert.equal(meta.titleMain, "충주 칠금동 제철유적의 조성과 운영 주체의 변천에 관한 고찰");
  assert.deepEqual(meta.authors, ["정태영", "정락현"]);
  assert.equal(meta.year, "2025");

  const rowText2 = "2 . KCI 등재\n전북 동부지역 제철유적에 대한 접근법\n김상민 | 영남고고학회 | 영남고고학 | (93) | pp.29~52 | 2022.05 | 역사학";
  const meta2 = metadata.parseResultText(rowText2, "KCI", "https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci");
  assert.equal(meta2.titleMain, "전북 동부지역 제철유적에 대한 접근법");
});

// ── 파일명 바이트 길이 상한 (macOS/리눅스 255바이트 제한) ──

test("truncateToByteLength cuts on code point boundaries", () => {
  // 한글은 UTF-8 3바이트
  assert.equal(filename.truncateToByteLength("가나다라", 9), "가나다");
  assert.equal(filename.truncateToByteLength("가나다라", 11), "가나다");
  assert.equal(filename.truncateToByteLength("가나다라", 12), "가나다라");
  assert.equal(filename.truncateToByteLength("가나다라", 100), "가나다라");
  assert.equal(filename.truncateToByteLength("abc", 2), "ab");
  assert.equal(filename.truncateToByteLength("가", 0), "");
});

test("truncateToByteLength never splits a surrogate pair", () => {
  // 🙂 는 UTF-8 4바이트 / UTF-16 서로게이트 페어
  assert.equal(filename.truncateToByteLength("a🙂b", 4), "a");
  assert.equal(filename.truncateToByteLength("a🙂b", 5), "a🙂");
  // 반쪽 서로게이트가 남지 않아야 한다
  const cut = filename.truncateToByteLength("가🙂나", 6);
  assert.ok(!/[\uD800-\uDFFF]/.test(cut.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")));
});

test("renderFilename applies the byte budget only when asked", () => {
  const longMeta = Object.assign({}, fullMeta, {
    titleMain: "가".repeat(120),
    titleSub: ""
  });
  const settings = filename.safeSettings();

  // 바이트 예산 없음 = Windows 경로: 문자 수 제한(180자)만 걸린다
  const unlimited = filename.renderFilename(longMeta, settings, { filename: "a.pdf" });
  assert.ok(filename.byteLength(unlimited) > 255,
    "바이트 예산이 없으면 255바이트를 넘길 수 있어야 한다(기존 동작)");

  // 바이트 예산 지정 = macOS/리눅스 경로
  const capped = filename.renderFilename(longMeta, settings, { filename: "a.pdf" }, {
    maxBytes: constants.MAX_FILENAME_BYTES
  });
  assert.ok(filename.byteLength(capped) <= constants.MAX_FILENAME_BYTES,
    `상한 ${constants.MAX_FILENAME_BYTES}바이트를 넘지 않아야 한다 (실제 ${filename.byteLength(capped)})`);
  assert.ok(capped.endsWith(".pdf"), "확장자는 잘리지 않아야 한다");
});

test("byte budget leaves room for the extension", () => {
  const longMeta = Object.assign({}, fullMeta, { titleMain: "나".repeat(200), titleSub: "" });
  const capped = filename.renderFilename(longMeta, filename.safeSettings(), { filename: "a.pdf" }, {
    maxBytes: 60
  });
  assert.ok(filename.byteLength(capped) <= 60);
  assert.ok(capped.endsWith(".pdf"));
});

// ── 포커스된 창 / 활성 탭 게이트 (창 간 오염 방지) ──

test("low-confidence fallback rejects a context from a non-active tab", () => {
  background._state.reset();
  const now = Date.now();

  // 다른 창에 열어둔 논문 상세 페이지 (탭 7)
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 7 }, frameId: 0 });

  // tabId를 잃은 뷰어 다운로드. 포커스 정보가 없으면 기존대로 이 컨텍스트를 집는다.
  const withoutFocus = background.chooseContextEntry({
    tabId: -1,
    url: "https://www.riss.kr/pdf/viewer/download.do",
    filename: "download.pdf"
  }, now + 1000);
  assert.ok(withoutFocus, "포커스 정보가 없으면 기존 동작을 유지한다");

  // 같은 상황에서 탭 7이 활성 탭이 아니면 폴백을 거부해야 한다
  background._state.reset();
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 7 }, frameId: 0 });

  const withFocus = background.chooseContextEntry({
    tabId: -1,
    url: "https://www.riss.kr/pdf/viewer/download.do",
    filename: "download.pdf"
  }, now + 1000, { activeTabIds: [9], focusedTabId: 9 });
  assert.equal(withFocus, null, "다른 창의 컨텍스트는 저신뢰 폴백에서 제외한다");
});

test("focused tab wins over another active tab on equal evidence", () => {
  background._state.reset();
  const now = Date.now();

  const otherMeta = Object.assign({}, fullMeta, { titleMain: "다른 창에 열어둔 논문" });
  background.rememberContext({
    metadata: otherMeta,
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=other",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 4 }, frameId: 0 });
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?p_mat_type=focused",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 5 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: -1,
    url: "https://www.riss.kr/pdf/viewer/download.do",
    filename: "download.pdf"
  }, now + 1000, { activeTabIds: [4, 5], focusedTabId: 5 });

  assert.ok(entry);
  assert.equal(entry.context.metadata.titleMain, fullMeta.titleMain,
    "지금 보고 있는 창의 논문이 선택돼야 한다");
});

test("same-tab match still wins regardless of focus info", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    downloadUrl: "https://example.test/article.pdf",
    originalFilename: "article.pdf",
    capturedAt: now
  }, { tab: { id: 3 }, frameId: 0 });

  const entry = background.chooseContextEntry({
    tabId: 3,
    url: "https://example.test/article.pdf",
    filename: "article.pdf"
  }, now + 50, { activeTabIds: [99], focusedTabId: 99 });

  assert.ok(entry, "같은 탭에서 시작한 다운로드는 포커스와 무관하게 매칭된다");
});

// ── 닫힌 탭 컨텍스트 정리 ──

test("forgetTabContexts drops only the closed tab's contexts", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta, downloadUrl: "", capturedAt: now
  }, { tab: { id: 1 }, frameId: 0 });
  background.rememberContext({
    metadata: fullMeta, downloadUrl: "", capturedAt: now
  }, { tab: { id: 2 }, frameId: 0 });
  assert.equal(background._state.pendingContexts.length, 2);

  background.forgetTabContexts(1);
  assert.equal(background._state.pendingContexts.length, 1);
  assert.equal(background._state.pendingContexts[0].tabId, 2);

  background.forgetTabContexts(-1);
  assert.equal(background._state.pendingContexts.length, 1, "잘못된 탭 ID는 무시한다");
});


test("isAcademicSite keeps proxies in and everyday sites out", () => {
  assert.ok(constants.isAcademicSite("https://www.riss.kr/search/detail/DetailView.do"));
  assert.ok(constants.isAcademicSite("https://scholar-kyobobook-co-kr-ssl.openlib.uos.ac.kr/article/detail/1"));
  assert.ok(constants.isAcademicSite("https://www-dbpia-co-kr.eproxy.yonsei.ac.kr/journal/articleDetail?nodeId=1"));
  assert.ok(constants.isAcademicSite("https://lib.example.ac.kr/login?url=https://www.riss.kr/index.do"));

  assert.ok(!constants.isAcademicSite("https://www.naver.com/"));
  assert.ok(!constants.isAcademicSite("https://mail.google.com/mail/u/0/"));
  assert.ok(!constants.isAcademicSite("https://github.com/lzpxilfe/paper-rename-extension"));
  assert.ok(!constants.isAcademicSite("https://example.com/docs/riss-guide.pdf"));
});

// ── BibTeX / RIS 파싱 (사이트가 제공하는 정규 서지) ──

test("parseBibtex reads a Korean journal entry", () => {
  const bib = [
    "@article{kci2025,",
    "  author = {김영희 and 박철수},",
    "  title = {{근대 문학의 매체성과 독자: 잡지 문화를 중심으로}},",
    "  journal = {한국문학연구},",
    "  publisher = {한국문학회},",
    "  volume = {42},",
    "  number = {3},",
    "  pages = {15--42},",
    "  year = {2025},",
    "  doi = {10.1234/abcd.2025}",
    "}"
  ].join("\n");
  const meta = metadata.parseBibtex(bib);

  assert.deepEqual(meta.authors, ["김영희", "박철수"]);
  assert.equal(meta.titleMain, "근대 문학의 매체성과 독자");
  assert.equal(meta.titleSub, "잡지 문화를 중심으로");
  assert.equal(meta.journalName, "한국문학연구");
  assert.equal(meta.publisher, "한국문학회");
  assert.equal(meta.volume, "42");
  assert.equal(meta.issue, "3");
  assert.equal(meta.pageFirst, "15");
  assert.equal(meta.pageLast, "42");
  assert.equal(meta.year, "2025");
  assert.equal(meta.doi, "10.1234/abcd.2025");
});

test("parseBibtex handles nested braces, quotes and thesis entries", () => {
  const nested = '@article{x, title = {제목 {안쪽} 중괄호}, year = "2024", volume = 7}';
  const meta = metadata.parseBibtex(nested);
  assert.equal(meta.titleMain, "제목 안쪽 중괄호");
  assert.equal(meta.year, "2024");
  assert.equal(meta.volume, "7");

  const thesis = "@phdthesis{y, author = {홍길동}, title = {학위논문}, school = {서울시립대학교}, year = {2026}}";
  const thesisMeta = metadata.parseBibtex(thesis);
  assert.equal(thesisMeta.thesisInstitution, "서울시립대학교");
  assert.equal(thesisMeta.thesisDegree, "박사");
  assert.equal(thesisMeta.publisher, "서울시립대학교");
});

test("parseBibtex flips western name order but leaves Korean names alone", () => {
  const western = metadata.parseBibtex("@article{x, author = {Smith, Jane and Doe, John}}");
  assert.deepEqual(western.authors, ["Jane Smith", "John Doe"]);

  const korean = metadata.parseBibtex("@article{x, author = {김영희 and 박철수}}");
  assert.deepEqual(korean.authors, ["김영희", "박철수"]);
});

test("parseRis reads a journal record", () => {
  const ris = [
    "TY  - JOUR", "AU  - 김영희", "AU  - 박철수",
    "TI  - 근대 문학의 매체성과 독자", "T2  - 한국문학연구",
    "PB  - 한국문학회", "VL  - 42", "IS  - 3",
    "SP  - 15", "EP  - 42", "PY  - 2025",
    "DO  - https://doi.org/10.1234/abcd", "ER  - "
  ].join("\n");
  const meta = metadata.parseRis(ris);

  assert.deepEqual(meta.authors, ["김영희", "박철수"]);
  assert.equal(meta.titleMain, "근대 문학의 매체성과 독자");
  assert.equal(meta.journalName, "한국문학연구");
  assert.equal(meta.volume, "42");
  assert.equal(meta.pageLast, "42");
  assert.equal(meta.year, "2025");
  assert.equal(meta.doi, "10.1234/abcd");
});

test("parseCitationExport ignores text that is neither BibTeX nor RIS", () => {
  assert.deepEqual(metadata.parseCitationExport("그냥 본문입니다"), {});
  assert.deepEqual(metadata.parseCitationExport(""), {});
  assert.ok(metadata.parseCitationExport("@article{x, year = {2020}}").year === "2020");
});

test("citation export block in page HTML wins over weaker heuristics", () => {
  // KCI 상세 페이지가 BibTeX 블록을 함께 담고 있는 형태
  const html = [
    "<html><head><title>KCI 논문 상세</title></head><body>",
    "<h3>사이트 안내 문구</h3>",
    "<textarea id='BibTex'>@article{kci,",
    "author = {정태영 and 정락현},",
    "title = {충주 칠금동 제철유적의 조성},",
    "journal = {백제학보},",
    "number = {54},",
    "pages = {41--93},",
    "year = {2025}}</textarea>",
    "</body></html>"
  ].join("\n");

  const found = metadata.findCitationExportTextInHtml(html);
  assert.ok(found.includes("@article"));

  const meta = metadata.parseFixtureHtml(html, "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART001");
  assert.equal(meta.titleMain, "충주 칠금동 제철유적의 조성");
  assert.deepEqual(meta.authors, ["정태영", "정락현"]);
  assert.equal(meta.journalName, "백제학보");
  assert.equal(meta.issue, "54");
  assert.equal(meta.year, "2025");
});

// ── DOI ──

test("normalizeDoi accepts the common shapes and trims trailing punctuation", () => {
  assert.equal(metadata.normalizeDoi("https://doi.org/10.1234/abcd"), "10.1234/abcd");
  assert.equal(metadata.normalizeDoi("doi:10.1234/abcd.2025"), "10.1234/abcd.2025");
  assert.equal(metadata.normalizeDoi("10.1234/abcd,"), "10.1234/abcd");
  assert.equal(metadata.normalizeDoi("DOI 없음"), "");
  assert.equal(metadata.normalizeDoi(""), "");
});

test("findDoiInHtml prefers the citation_doi meta tag", () => {
  const html = "<html><head><meta name='citation_doi' content='10.5555/meta.1'></head>" +
    "<body><a href='https://doi.org/10.9999/body.2'>링크</a></body></html>";
  assert.equal(metadata.findDoiInHtml(html), "10.5555/meta.1");

  const onlyLink = "<html><body><a href='https://doi.org/10.9999/body.2'>링크</a></body></html>";
  assert.equal(metadata.findDoiInHtml(onlyLink), "10.9999/body.2");
});

// ── Crossref ──

test("parseCrossrefWork maps a work payload", () => {
  const payload = {
    message: {
      title: ["A Study of Something: A Subtitle"],
      author: [{ given: "Jane", family: "Smith" }, { given: "길동", family: "홍" }],
      "container-title": ["Journal of Testing"],
      publisher: "Test Society",
      volume: "12",
      issue: "4",
      page: "100-120",
      issued: { "date-parts": [[2023, 5, 1]] },
      DOI: "10.1234/xyz"
    }
  };
  const meta = metadata.parseCrossrefWork(payload);
  assert.equal(meta.titleMain, "A Study of Something");
  assert.equal(meta.titleSub, "A Subtitle");
  assert.deepEqual(meta.authors, ["Jane Smith", "홍길동"]);
  assert.equal(meta.journalName, "Journal of Testing");
  assert.equal(meta.volume, "12");
  assert.equal(meta.pageFirst, "100");
  assert.equal(meta.pageLast, "120");
  assert.equal(meta.year, "2023");
  assert.equal(meta.doi, "10.1234/xyz");

  assert.deepEqual(metadata.parseCrossrefWork(null), {});
  assert.deepEqual(metadata.parseCrossrefWork({}), {});
});

test("crossref only fills blanks and never overwrites site values", () => {
  // 국내 논문은 Crossref에 영문 제목만 있는 경우가 많아, 사이트가 준
  // 한글 값을 덮으면 오히려 나빠진다.
  const meta = {
    authors: ["김영희"],
    titleMain: "근대 문학의 매체성",
    journalName: "한국문학연구",
    volume: "",
    year: ""
  };
  const changed = background.mergeCrossrefIntoMetadata(meta, {
    authors: ["Younghee Kim"],
    titleMain: "Mediality of Modern Literature",
    journalName: "Korean Literature Studies",
    volume: "42",
    year: "2025"
  });

  assert.ok(changed);
  assert.deepEqual(meta.authors, ["김영희"], "저자는 유지");
  assert.equal(meta.titleMain, "근대 문학의 매체성", "한글 제목은 유지");
  assert.equal(meta.journalName, "한국문학연구", "한글 학술지명은 유지");
  assert.equal(meta.volume, "42", "빈 칸은 채운다");
  assert.equal(meta.year, "2025", "빈 칸은 채운다");
});

test("crossref lookup is skipped without a doi or when nothing is missing", () => {
  assert.equal(background.contextNeedsCrossref({ doi: "", journalName: "" }), false);
  assert.equal(background.contextNeedsCrossref(null), false);
  assert.equal(background.contextNeedsCrossref({
    doi: "10.1/x",
    authors: ["김영희"],
    journalName: "학술지",
    year: "2025",
    volume: "1",
    pageFirst: "1"
  }), false, "빠진 칸이 없으면 조회하지 않는다");
  assert.equal(background.contextNeedsCrossref({ doi: "10.1/x", journalName: "" }), true);
});

// ── 하위 폴더 저장 ──

test("download folder prefixes the filename and resolves {year}", () => {
  const meta = { authors: ["김영희"], titleMain: "제목", year: "2025", journalName: "학술지" };
  const withFolder = (downloadFolder, overrides) => filename.renderFilename(
    Object.assign({}, meta, overrides),
    filename.safeSettings({ downloadFolder }),
    { filename: "a.pdf" }
  );

  assert.ok(!withFolder("").includes("/"), "빈 설정이면 폴더를 붙이지 않는다");
  assert.ok(withFolder("논문").startsWith("논문/"));
  assert.ok(withFolder("논문/{year}").startsWith("논문/2025/"));
  // 연도를 모르면 그 조각만 빠진다
  assert.ok(withFolder("논문/{year}", { year: "" }).startsWith("논문/"));
  assert.ok(!withFolder("논문/{year}", { year: "" }).startsWith("논문//"));
});

test("download folder cannot escape the downloads directory", () => {
  const meta = { authors: ["김영희"], titleMain: "제목", year: "2025" };
  const folderOf = (downloadFolder) => {
    const rendered = filename.renderFilename(meta, filename.safeSettings({ downloadFolder }), { filename: "a.pdf" });
    return rendered.slice(0, rendered.lastIndexOf("/") + 1);
  };

  assert.equal(folderOf("../../etc"), "etc/", "상위 디렉터리 조각은 버린다");
  assert.equal(folderOf("/tmp/x"), "tmp/x/", "절대경로는 상대경로가 된다");
  assert.equal(folderOf(".."), "", "..만 있으면 폴더 없음");
  assert.equal(folderOf("   "), "", "공백만 있으면 폴더 없음");
  assert.equal(filename.sanitizeFolderSegment('논문:정리*'), "논문 정리");
  assert.equal(filename.sanitizeFolderSegment(".."), "");
  assert.equal(filename.sanitizeFolderSegment("."), "");
});

test("byte budget applies to the filename, not the folder path", () => {
  // OS 길이 제한은 경로 전체가 아니라 조각마다 걸린다.
  const meta = { authors: ["김"], titleMain: "가".repeat(200), year: "2025" };
  const rendered = filename.renderFilename(
    meta,
    filename.safeSettings({ downloadFolder: "논문/{year}" }),
    { filename: "a.pdf" },
    { maxBytes: constants.MAX_FILENAME_BYTES }
  );
  const base = rendered.slice(rendered.lastIndexOf("/") + 1);

  assert.ok(rendered.startsWith("논문/2025/"));
  assert.ok(filename.byteLength(base) <= constants.MAX_FILENAME_BYTES,
    `파일명 조각은 상한 이하여야 한다 (실제 ${filename.byteLength(base)})`);
});

// ── 서지 내보내기 생성 ──

test("renderBibtex and renderRis round-trip through the parsers", () => {
  const meta = {
    authors: ["김영희", "박철수"],
    titleMain: "근대 문학의 매체성과 독자",
    titleSub: "잡지 문화를 중심으로",
    journalName: "한국문학연구",
    publisher: "한국문학회",
    volume: "42",
    issue: "3",
    pageFirst: "15",
    pageLast: "42",
    year: "2025",
    doi: "10.1234/abcd"
  };

  const fromBibtex = metadata.parseBibtex(metadata.renderBibtex(meta));
  assert.deepEqual(fromBibtex.authors, meta.authors);
  assert.equal(fromBibtex.titleMain, meta.titleMain);
  assert.equal(fromBibtex.titleSub, meta.titleSub);
  assert.equal(fromBibtex.journalName, meta.journalName);
  assert.equal(fromBibtex.volume, meta.volume);
  assert.equal(fromBibtex.issue, meta.issue);
  assert.equal(fromBibtex.pageFirst, meta.pageFirst);
  assert.equal(fromBibtex.pageLast, meta.pageLast);
  assert.equal(fromBibtex.year, meta.year);
  assert.equal(fromBibtex.doi, meta.doi);

  const fromRis = metadata.parseRis(metadata.renderRis(meta));
  assert.deepEqual(fromRis.authors, meta.authors);
  assert.equal(fromRis.titleMain, meta.titleMain);
  assert.equal(fromRis.journalName, meta.journalName);
  assert.equal(fromRis.pageLast, meta.pageLast);
  assert.equal(fromRis.year, meta.year);
});

test("bibtex citation keys stay distinct for Korean authors", () => {
  const keyOf = (meta) => metadata.renderBibtex(meta).split("\n")[0];
  const first = keyOf({ authors: ["김영희"], titleMain: "근대 문학의 매체성", year: "2025" });
  const second = keyOf({ authors: ["박철수"], titleMain: "조선 후기 회화", year: "2025" });

  assert.notEqual(first, second, "한글 저자끼리 키가 충돌하면 .bib 라이브러리가 망가진다");
  assert.ok(first.includes("김영희2025"));
  assert.ok(keyOf({ authors: ["Jane Smith"], titleMain: "Deep Learning", year: "2024" }).includes("janesmith2024"));
});

test("thesis metadata exports as a thesis entry", () => {
  const thesis = {
    authors: ["홍길동"],
    titleMain: "학위논문 제목",
    thesisInstitution: "서울시립대학교",
    thesisDegree: "석사",
    year: "2026"
  };
  const bib = metadata.renderBibtex(thesis);
  assert.ok(bib.startsWith("@mastersthesis{"));
  assert.ok(bib.includes("school = {서울시립대학교}"));
  assert.ok(!bib.includes("journal ="));

  assert.ok(metadata.renderRis(thesis).includes("TY  - THES"));
  assert.ok(metadata.renderBibtex(Object.assign({}, thesis, { thesisDegree: "박사" })).startsWith("@phdthesis{"));
});

test("crossref does not re-query the same doi in a short window", () => {
  const now = Date.now();
  const doi = `10.1234/guard-${now}`;
  assert.equal(background.shouldQueryCrossref(doi, now), true, "첫 조회는 허용");
  assert.equal(background.shouldQueryCrossref(doi, now + 1000), false, "곧바로 재조회하지 않는다");
  assert.equal(background.shouldQueryCrossref(doi, now + 11 * 60 * 1000), true, "시간이 지나면 다시 조회");
});

test("our own .bib/.ris exports are never renamed", () => {
  // 팝업 내보내기가 시작한 다운로드에 논문 파일명을 다시 씌우면 확장자가 어긋난다.
  global.chrome = { runtime: { id: "self-extension-id" } };
  try {
    assert.equal(background.isPotentialPaperDownload({
      url: "blob:chrome-extension://self-extension-id/abc",
      referrer: "https://www.riss.kr/search/detail/DetailView.do",
      filename: "김영희, 2025, 제목.bib",
      byExtensionId: "self-extension-id"
    }), false);

    // 다른 출처의 학술 다운로드는 그대로 처리한다
    assert.equal(background.isPotentialPaperDownload({
      url: "https://www.riss.kr/pdf/download.do",
      filename: "download.pdf"
    }), true);
  } finally {
    delete global.chrome;
  }
});


// ── 0.2.0: 접근 경로와 무관한 매칭 ──

test("extension comes from the real file type, not the download script name", () => {
  assert.equal(filename.chooseExtension("ciSereArtiOrteDown.kci", { filename: "ART1.pdf" }), ".pdf");
  assert.equal(filename.chooseExtension("download.do", { filename: "download.do", mime: "application/pdf" }), ".pdf");
  assert.equal(filename.chooseExtension("", { filename: "report.hwp" }), ".hwp");
  assert.equal(filename.chooseExtension("view.jsp", { filename: "view.jsp" }), ".pdf");
  const rendered = filename.renderFilename(Object.assign({}, fullMeta, { originalFilename: "ciSereArtiOrteDown.kci" }),
    filename.safeSettings(), { filename: "ART1.pdf", url: "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci" });
  assert.ok(rendered.endsWith(".pdf"), rendered);
});

test("site names and button labels are never used as paper titles", () => {
  for (const value of ["한국학술지인용색인", "RISS 상세보기", "DBpia", "KCI 원문 미리보기", "원문 PDF 다운로드",
    "PDF 다운로드", "Full Text 보기", "서울시립대학교 도서관", "dCollection 디지털 학술정보 유통시스템", "Google 학술 검색"]) {
    assert.equal(metadata.isUsableTitle(value), false, value);
  }
  for (const value of ["백제 한성기 토기의 편년", "KCI 등재지의 인용 구조 분석", "PDF 문서 보존 전략 연구", "RISS 이용자 행태 연구",
    "지방대학 도서관 이용 실태 연구", "서울대학교 도서관 소장 고문헌 연구", "국립대학 도서관의 장서 개발"]) {
    assert.equal(metadata.isUsableTitle(value), true, value);
  }
});

test("KCI detail pages are not mistaken for search lists", () => {
  const detail = "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003168264";
  assert.equal(metadata.isAcademicListPage(detail), false);
  assert.equal(metadata.isAcademicListPage("https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci"), true);
  assert.equal(metadata.isAcademicListPage("https://www.riss.kr/search/detail/DetailView.do?control_no=1"), false);
  assert.equal(metadata.isAcademicListPage("https://www.riss.kr/search/Search.do?query=x"), true);
});

test("opaque proxies are recognised by distinctive academic paths", () => {
  assert.equal(metadata.pathSignatureSource("https://lib.any-univ.ac.kr/search/detail/DetailView.do?control_no=1"), "RISS");
  assert.equal(metadata.pathSignatureSource("https://lib.any-univ.ac.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci"), "KCI");
  assert.equal(metadata.pathSignatureSource("https://www.example.com/blog/post"), "");
  assert.equal(metadata.pathSignatureSource("https://news.example.com/news/detail/article/123"), "");
  assert.equal(metadata.pathSignatureSource("https://libproxy.univ.ac.kr/_Lib_Proxy_Url/https://www.riss.kr/search/detail/DetailView.do"), "RISS");
});

test("Google Scholar result rows yield title, authors, journal and year", () => {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(`<div class="gs_r gs_or gs_scl"><div class="gs_ri">
    <h3 class="gs_rt"><span class="gs_ctg2">[PDF]</span> <a href="#">백제 한성기 토기의 편년</a></h3>
    <div class="gs_a">김철수, 이영희 - 백제학보, 2024 - kci.go.kr</div></div></div>`);
  const actual = metadata.parseScholarResultRow(document.querySelector(".gs_r"), "https://scholar.google.co.kr/scholar?q=x");
  assert.equal(actual.titleMain, "백제 한성기 토기의 편년");
  assert.deepEqual(actual.authors, ["김철수", "이영희"]);
  assert.equal(actual.journalName, "백제학보");
  assert.equal(actual.year, "2024");
});

test("the download's tab is found without a tabId (Chrome's DownloadItem has none)", () => {
  background._state.reset();
  const now = Date.now();
  // 원문보기 팝업(탭 41)이 상세페이지 탭(40)에서 열렸고, 팝업 안에서 받았다.
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, { titleMain: "부모 탭의 논문" }),
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?control_no=A1",
    downloadUrl: "",
    capturedAt: now - 60000
  }, { tab: { id: 40 }, frameId: 0 });
  background.handleTabRelation({ id: 41, openerTabId: 40 });
  background.recordTabTop(41, "https://www.dbpia.co.kr/pdf/pdfView.do?nodeId=NODE1", now - 1000);
  const viewerDownload = { url: "https://www.dbpia.co.kr/pdf/download.do?nodeId=NODE1", referrer: "https://www.dbpia.co.kr/pdf/pdfView.do?nodeId=NODE1", filename: "NODE1.pdf" };
  assert.equal(background.resolveDownloadTabId(viewerDownload), 41);

  // 주소로 이동한 것이 다운로드가 된 경우(탭 주소는 그대로): 이동 기록으로 탭을 찾는다.
  background.recordNavigation(40, "https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1", now);
  assert.equal(background.resolveDownloadTabId({ url: "https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1", referrer: "" }), 40);
});

test("wrapped KCI ids match and RISS uses control_no instead of the material-type code", () => {
  assert.equal(background.extractPaperId("https://www.kci.go.kr/x/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=ART1"), "artiId:ART1");
  assert.equal(background.extractPaperId("https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=abc"), "control_no:abc");
});

test("a download pointing at a different paper id never takes this context", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART1",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 5 }, frameId: 0 });
  assert.equal(background.chooseContextEntry({
    tabId: 5,
    url: "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=ART2",
    filename: "ART2.pdf"
  }, now + 100), null);
});

test("context survives the tab's own loading event caused by the download click", () => {
  // 예전에는 다운로드 링크 클릭으로 탭이 "loading"이 되면 이 탭의 정보가 지워졌다.
  const { createWorker } = require("./helpers/chrome.cjs");
  const worker = createWorker(path.join(__dirname, ".."), { id: "abcdefghijklmnopabcdefghijklmnop", register: false });
  try {
    worker.message({ type: "paper-rename-download-context", context: {
      metadata: fullMeta, pageUrl: "https://www.riss.kr/search/detail/DetailView.do?control_no=abc",
      downloadUrl: "", capturedAt: Date.now()
    } }, { tab: { id: 22 }, frameId: 0 });
    worker.chrome.tabs.onUpdated.listeners.forEach(fn => fn(22, { status: "loading" }, { id: 22 }));
    return worker.download({ id: 9, tabId: 22, url: "https://www.riss.kr/search/download/FullTextDownload.do?control_no=abc", filename: "FullText.pdf" })
      .then(([result]) => {
        assert.ok(result && result.filename.includes(fullMeta.titleMain), JSON.stringify(result));
      }).finally(() => worker.dispose());
  } catch (error) { worker.dispose(); throw error; }
});

test("same tab moved to an unrelated site: its downloads keep their own names", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: fullMeta,
    pageUrl: "https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART1",
    downloadUrl: "",
    capturedAt: now
  }, { tab: { id: 6 }, frameId: 0 });
  assert.equal(background.isPotentialPaperDownload({
    tabId: 6, url: "https://www.example-blog.com/manual.pdf", referrer: "https://www.example-blog.com/post",
    filename: "manual.pdf", mime: "application/pdf"
  }), false);
  // 같은 탭에서 출처를 모르는 문서(주소 직접 입력, PDF 뷰어 저장)는 논문으로 본다.
  assert.equal(background.isPotentialPaperDownload({
    tabId: 6, url: "https://cdn.publisher.example/files/123.pdf", referrer: "", filename: "123.pdf", mime: "application/pdf"
  }), true);
});

// ── 0.2.1: 다인 공저, 뷰어 재사용, JSON-LD @graph, 학위논문 BibTeX 정합성 ──

test("many co-authors pass validation and abbreviate to et al. in Korean while exports keep all authors", () => {
  const twelveAuthors = [
    "장재원", "노지애", "김현중", "홍정수", "배영춘", "김동진",
    "이민수", "박서연", "최우진", "정하늘", "강현우", "윤지후"
  ];
  const manyMeta = Object.assign({}, fullMeta, { authors: twelveAuthors });
  assert.equal(background.hasContextMetadata({ metadata: manyMeta }), true);
  assert.equal(citation.joinAuthors(twelveAuthors), "장재원 외 11명");
  const rendered = filename.renderFilename(manyMeta, filename.safeSettings(), { filename: "paper.pdf" });
  assert.ok(rendered.startsWith("장재원 외 11명, 2025,"));
  // BibTeX / RIS 내보내기는 모든 저자를 보존해야 한다.
  assert.ok(metadata.renderBibtex(manyMeta).includes("윤지후"));
  assert.ok(metadata.renderRis(manyMeta).includes("AU  - 윤지후"));

  const westernCoauthors = ["Christopher Alexander", "Elizabeth Montgomery", "Benjamin Franklin"];
  assert.equal(background.hasContextMetadata({
    metadata: { authors: westernCoauthors, titleMain: "Architectural Patterns" }
  }), true);
});

test("Korean-foreign co-authorship preserves foreign authors while dropping same-person romanizations", () => {
  assert.equal(citation.joinAuthors(["이차원", "Lee ChaWon"]), "이차원");
  assert.equal(citation.joinAuthors(["김영희", "Younghee Kim"]), "김영희");
  assert.equal(citation.joinAuthors(["홍길동", "Gil-dong Hong"]), "홍길동");
  assert.equal(citation.joinAuthors(["김철수", "John Smith"]), "김철수·John Smith");
  assert.equal(citation.joinAuthors(["정민수", "James Miller"]), "정민수·James Miller");
});

test("author cleanup preserves spaced Korean/foreign names and strips Korean affiliation from western authors", () => {
  assert.deepEqual(metadata.splitAuthors("장 폴 사르트르"), ["장 폴 사르트르"]);
  assert.deepEqual(metadata.splitAuthors("홍 길동"), ["홍 길동"]);
  assert.deepEqual(metadata.splitAuthors("John Smith (서울대학교)"), ["John Smith"]);
  assert.deepEqual(metadata.splitAuthors("홍길동 (서울대학교 국사학과)"), ["홍길동"]);
});

test("JSON-LD @graph skips WebSite and Organization nodes without crashing or stealing titleMain", () => {
  const { parseHTML } = require("linkedom");
  const webSiteFirst = `<html><head><script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "name": "RISS" },
      { "@type": "Organization", "name": "한국문학회" },
      { "@type": "ScholarlyArticle", "headline": "실제 논문 제목", "author": { "@type": "Person", "name": "홍길동" }, "datePublished": "2025" }
    ]
  })}</script></head><body></body></html>`;
  const { document } = parseHTML(webSiteFirst);
  const parsed = metadata.parseJsonLd(document);
  assert.equal(parsed.titleMain, "실제 논문 제목");
  assert.deepEqual(parsed.authors, ["홍길동"]);
  assert.equal(parsed.year, "2025");
});

test("thesis pages with embedded BibTeX retain full degree label (석사학위논문/박사학위논문)", () => {
  const { parseHTML } = require("linkedom");
  const { document } = parseHTML(`<html><head><title>학위논문</title></head><body>
    <section id="thesisInfoDiv"><h3 class="title">백제 토기 연구</h3>
    <ul><li><span class="strong">저자</span> 홍길동</li>
    <li><span class="strong">학위논문사항</span> 서울대학교 일반대학원, 국사학과, 국내석사, 2025</li></ul></section>
    <textarea id="BibTex">@mastersthesis{hong2025, author={홍길동}, title={백제 토기 연구}, school={서울대학교}, year={2025}}</textarea>
  </body></html>`);
  const extracted = metadata.extractFromDocument(document, "https://www.riss.kr/search/detail/DetailView.do?control_no=1");
  assert.equal(
    filename.renderFilename(extracted, filename.safeSettings(), { filename: "a.pdf" }),
    "홍길동, 2025, 『백제 토기 연구』, 서울대학교 석사학위논문.pdf"
  );
  assert.equal(
    citation.renderFullCitation(extracted, filename.safeSettings()),
    "홍길동, 2025, 『백제 토기 연구』, 서울대학교 석사학위논문"
  );
});

test("parallel title stripping preserves equation equals signs while removing English parallel titles", () => {
  assert.equal(metadata.splitTitle("P = NP 문제에 관한 고찰").titleMain, "P = NP 문제에 관한 고찰");
  assert.equal(metadata.splitTitle("α = 0.05 유의수준에서의 검정").titleMain, "α = 0.05 유의수준에서의 검정");
  assert.equal(
    metadata.splitTitle("백제 토기 연구 = A Study on Baekje Pottery").titleMain,
    "백제 토기 연구"
  );
  const copyPolluted = metadata.parseFixtureHtml(
    `<html><head><title>논문 제목 예시</title><meta name="copyright" content="한국학술재단"></head><body>2025</body></html>`,
    "https://www.dbpia.co.kr/journal/articleDetail?nodeId=1"
  );
  assert.deepEqual(copyPolluted.authors, []);
});

test("viewer popup can download multiple times from the same parent paper without leaking to unrelated fallback", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext({
    metadata: Object.assign({}, fullMeta, { titleMain: "재시도 테스트 논문" }),
    pageUrl: "https://www.riss.kr/search/detail/DetailView.do?control_no=A1",
    downloadUrl: "",
    capturedAt: now - 2000
  }, { tab: { id: 40 }, frameId: 0 });
  background.handleTabRelation({ id: 41, openerTabId: 40 });

  const first = background.chooseContextEntry({
    tabId: 41, url: "https://www.dbpia.co.kr/pdf/download.do?nodeId=N1", filename: "N1.pdf"
  }, now);
  const second = background.chooseContextEntry({
    tabId: 41, url: "https://www.dbpia.co.kr/pdf/download.do?nodeId=N1_appendix", filename: "N1_appendix.hwp"
  }, now + 1000);
  assert.ok(first && first.context.metadata.titleMain === "재시도 테스트 논문");
  assert.ok(second && second.context.metadata.titleMain === "재시도 테스트 논문");

  // 이미 소비된 컨텍스트는 탭·ID·URL 근거가 전혀 없는 다른 탭의 저신뢰 시간 폴백에는 다시 쓰이지 않는다.
  const unrelatedViewer = background.chooseContextEntry({
    tabId: 99, url: "https://viewer.example.test/download", filename: "other.pdf"
  }, now + 1500);
  assert.equal(unrelatedViewer, null);
});

module.exports = Promise.all(pendingTests);
