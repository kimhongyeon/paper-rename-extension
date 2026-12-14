// 1단계 이식 테스트. 원본(legacy-paper/tests/run-tests.js)의 백그라운드 테스트를 그대로 옮겼다.
// 원본은 모듈 하나를 공유하며 _state.reset()으로 초기화했다. 같은 방식으로 팩토리를 한 번 만들어 공유한다.
// 원본 테스트는 chrome 전역이 없는 상태로 돌았다. Vitest에서는 chrome이 가짜 브라우저이므로 테스트마다 없앤다.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { createPaperBackground } from '../../../src/core/background/paper-background';
import * as citation from '../../helpers/legacy-paper-citation';
import { CONTEXT_TTL_MS } from '../../../src/core/config/timing';
import * as filename from '../../helpers/legacy-paper-filename';
import { blankMetadata } from '../../../src/core/extract/paper-metadata';
import { renderPaperBibtex, renderPaperRis } from '../../../src/core/format/paper-export';

void citation;

const background = createPaperBackground();
// 원본처럼 capturedAt 없는 컨텍스트 모양도 넘긴다.
const hasContextMetadata = (context: object) =>
  background.hasContextMetadata(context as Parameters<typeof background.hasContextMetadata>[0]);

beforeEach(() => {
  vi.stubGlobal('chrome', undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const fullMeta = {
  authors: ['김영희', '박철수'],
  titleMain: '근대 문학의 매체성과 독자',
  titleSub: '잡지 문화를 중심으로',
  journalName: '한국문학연구',
  volume: '42',
  issue: '3',
  publisher: '한국문학회',
  year: '2025',
  pageFirst: '15',
  pageLast: '42',
  originalFilename: 'article.pdf',
  source: 'RISS',
  pageUrl: 'https://example.test',
};

it('RISS 서지 내보내기는 Excel과 텍스트도 원래 이름을 유지한다', () => {
  const url = 'https://www.riss.kr/ExportApply.do';
  for (const filename of ['export.xls', 'export.txt', 'export.ris']) {
    assert.ok(!background.isPotentialPaperDownload({ url, filename }));
    assert.ok(
      !background.isPotentialPaperDownload({ url: 'https://www.riss.kr/link', finalUrl: url + '?id=1', filename }),
    );
  }
  assert.ok(
    background.isPotentialPaperDownload({ url: 'https://www.riss.kr/FullTextDownload.do', filename: 'data.xls' }),
  );
});

it('DBpia Excel 인용 내보내기만 제외하고 일반 첨부는 이름을 바꾼다', () => {
  const url = 'https://www.dbpia.co.kr/mylib/quoteExcelDownload';
  const filename = 'dbpia_metadata_20261214.xlsx';
  assert.ok(!background.isPotentialPaperDownload({ url, filename }));
  assert.ok(
    !background.isPotentialPaperDownload({ url: 'https://www.dbpia.co.kr/link', finalUrl: url + '?id=1', filename }),
  );
  assert.ok(background.isPotentialPaperDownload({ url: url + 'Attachment', filename }));
  assert.ok(background.isPotentialPaperDownload({ url: 'https://www.dbpia.co.kr/journal/download', filename }));
});

it('background chooses the nearest same-tab context', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      downloadUrl: 'https://example.test/article.pdf',
      originalFilename: 'article.pdf',
      capturedAt: now,
    },
    { tab: { id: 3 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: 3,
      url: 'https://example.test/article.pdf',
      filename: 'article.pdf',
    },
    now + 50,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain);
});

it('background ignores expired contexts', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      downloadUrl: 'https://example.test/article.pdf',
      capturedAt: now - CONTEXT_TTL_MS - 1000,
    },
    { tab: { id: 3 }, frameId: 0 },
  );

  assert.equal(background.chooseContextEntry({ tabId: 3, url: 'https://example.test/article.pdf' }, now), null);
});

it('background returns null when no context matches', () => {
  background._state.reset();
  assert.equal(background.chooseContextEntry({ tabId: 1, url: 'https://example.test/article.pdf' }), null);
});

it('background accepts one recent context for viewer-mediated downloads', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://www.riss.kr/search/Search.do?query=test',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 7 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: 12,
      url: 'https://viewer.example.test/download',
      filename: 'download.pdf',
    },
    now + 1000,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain);
});

it('background uses newest RISS context when viewer download is delayed', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: Object.assign({}, fullMeta, {
        titleMain: '검색결과 카드 제목',
        publisher: '검색결과 기관',
      }),
      pageUrl: 'https://www.riss.kr/search/Search.do?query=test',
      downloadUrl: '',
      capturedAt: now - 1000,
    },
    { tab: { id: 7 }, frameId: 0 },
  );
  background.rememberContext(
    {
      metadata: Object.assign({}, fullMeta, {
        titleMain: '상세페이지 보강 제목',
        publisher: '서울시립대학교 국사학과 석사학위논문',
      }),
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 7 }, frameId: 0 },
  );
  background.handleTabRelation({
    id: 12,
    url: 'https://viewer.example.test/download',
    openerTabId: 7,
  });

  const entry = background.chooseContextEntry(
    {
      tabId: 12,
      url: 'https://viewer.example.test/download',
      filename: '000000035976_20260615105228',
    },
    now + 30000,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, '상세페이지 보강 제목');
  assert.equal(entry.context.metadata?.publisher, '서울시립대학교 국사학과 석사학위논문');
});

it('background waits briefly for enriched RISS context before consuming search context', () =>
  new Promise<void>((resolve, reject) => {
    background._state.reset();
    const now = Date.now();
    background.rememberContext(
      {
        metadata: Object.assign({}, fullMeta, {
          titleMain: '검색결과 카드 제목',
          publisher: '검색결과 기관',
          source: 'RISS',
        }),
        source: 'RISS',
        pageUrl: 'https://www.riss.kr/search/Search.do?query=test',
        downloadUrl: '',
        capturedAt: now,
      },
      { tab: { id: 7 }, frameId: 0 },
    );

    background.findContextEntry(
      {
        tabId: 12,
        url: 'https://viewer.example.test/download',
        filename: '000000035976_20260615105228',
      },
      (entry) => {
        try {
          assert.ok(entry);
          assert.equal(entry.context.metadata?.titleMain, '상세페이지 보강 제목');
          assert.equal(entry.context.metadata?.publisher, '서울시립대학교 국사학과 석사학위논문');
          resolve();
        } catch (error) {
          reject(error);
        }
      },
    );

    setTimeout(() => {
      background.rememberContext(
        {
          metadata: Object.assign({}, fullMeta, {
            titleMain: '상세페이지 보강 제목',
            publisher: '서울시립대학교 국사학과 석사학위논문',
            source: 'RISS',
          }),
          source: 'RISS',
          pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09',
          downloadUrl: '',
          capturedAt: Date.now(),
        },
        { tab: { id: 7 }, frameId: 0 },
      );
    }, 100);
  }));

it('background ignores blank viewer contexts', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://www.riss.kr/search/Search.do?query=test',
      capturedAt: now,
    },
    { tab: { id: 7 }, frameId: 0 },
  );
  background.rememberContext(
    {
      metadata: blankMetadata('RISS', 'https://viewer.riss.kr'),
      pageUrl: 'https://viewer.riss.kr',
      capturedAt: now + 1000,
    },
    { tab: { id: 9 }, frameId: 0 },
  );

  assert.equal(background._state.pendingContexts.length, 1);
  assert.equal(background._state.pendingContexts[0]?.context.metadata?.titleMain, fullMeta.titleMain);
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

it('dCollection public resource PDF url shares id with detail context', () => {
  background._state.reset();
  const now = Date.now();
  const dcolMeta = {
    authors: ['임초롱', '주상훈'],
    titleMain: '경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징',
    journalName: '문화재',
    volume: '55',
    issue: '1',
    publisher: '국립문화재연구소',
    year: '2022',
    source: 'dCollection',
    pageUrl: 'https://scholar.dcollection.net/srch/srchDetail/200000611177',
  };

  background.rememberContext(
    {
      metadata: dcolMeta,
      pageUrl: 'https://scholar.dcollection.net/srch/srchDetail/200000611177',
      downloadUrl: "javascript:orgView('200000611177');",
      capturedAt: now,
    },
    { tab: { id: 61 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: 62,
      url: 'https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf',
      filename: '200000611177_20260616105509.pdf',
    },
    now + 500,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, dcolMeta.titleMain);
});

it('download diagnostics are opt-in and record matching reasons', () => {
  background._state.reset();
  const item = {
    tabId: 7,
    url: 'https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf',
    filename: '200000611177_20260616105509.pdf',
  };

  assert.equal(
    background.recordDownloadDiagnostic({
      status: 'no-context',
      reason: 'disabled-by-default',
      downloadItem: item,
    }),
    null,
  );
  assert.equal(background._state.recentDiagnostics.length, 0);

  background._state.setDiagnosticsEnabled(true);
  const diagnostic = background.recordDownloadDiagnostic({
    status: 'renamed',
    reason: 'dcollection-detail-fetch',
    downloadItem: item,
    suggestedFilename:
      '임초롱·주상훈, 2022, 「경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징」, 『문화재』 55(1), 국립문화재연구소.pdf',
    entry: {
      tabId: 7,
      frameId: 0,
      diagnosticMatch: {
        score: 12,
        reason: 'dcollection-detail-fetch',
        itemId: 'dcollection:200000611177',
        contextId: 'dcollection:200000611177',
      },
      context: {
        pageUrl: 'https://scholar.dcollection.net/srch/srchDetail/200000611177',
        downloadUrl: item.url,
        capturedAt: 0,
        metadata: {
          authors: ['임초롱', '주상훈'],
          titleMain: '경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징',
          source: 'dCollection',
          year: '2022',
        },
      },
    },
  });

  assert.equal(background._state.recentDiagnostics.length, 1);
  assert.equal(diagnostic?.status, 'renamed');
  assert.equal(diagnostic?.itemId, 'dcollection:200000611177');
  assert.equal(diagnostic?.match?.reason, 'dcollection-detail-fetch');
  assert.equal(diagnostic?.context?.metadata?.titleMain, '경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징');

  background.clearDownloadDiagnostics();
  assert.equal(background._state.recentDiagnostics.length, 0);
});

// 2.4(PLAN.md S3): 서비스 워커는 더 이상 dCollection 상세 페이지를 가져오지 않는다(콘텐츠 스크립트가 미리 한다:
// tests/legacy/content-runtime.test.ts). 컨텍스트가 없으면 제안하지 않는다.
it('background never fetches dCollection detail pages for a direct public resource PDF', () =>
  new Promise<void>((resolve, reject) => {
    background._state.reset();
    const originalFetch = global.fetch;
    let fetched = false;
    global.fetch = (async () => {
      fetched = true;
      return { ok: true, text: async () => dcollectionDetailHtml };
    }) as unknown as typeof fetch;
    background.findContextEntry(
      {
        tabId: -1,
        url: 'https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf',
        filename: '200000611177_20260616105509.pdf',
      },
      (entry) => {
        global.fetch = originalFetch;
        try {
          assert.equal(entry, null);
          assert.equal(fetched, false);
          resolve();
        } catch (error) {
          reject(error);
        }
      },
    );
  }));

it('background ignores dCollection viewer service metadata', () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext(
    {
      metadata: {
        authors: [],
        titleMain: 'dCollection 디지털 학술정보 유통시스템',
        year: '2026',
        source: 'dCollection',
        pageUrl: 'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568',
      },
      pageUrl: 'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568',
      capturedAt: now,
    },
    { tab: { id: 51 }, frameId: 0 },
  );

  assert.equal(background._state.pendingContexts.length, 0);
});

it('dCollection viewer background match links details using streamdocsId', () => {
  background._state.reset();
  const now = Date.now();

  // 1. 상세페이지에서 "원문보기" 클릭 시뮬레이션
  const downloadUrl = 'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=72059375539019568';

  const dcolMeta = {
    authors: ['정태준'],
    titleMain: '인공지능을 활용한 매장유산 분포 예측 통합 연구',
    publisher: '서울시립대학교 석사학위논문',
    year: '2025',
    originalFilename: 'article.pdf',
    source: 'dCollection',
    pageUrl: 'https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567',
  };

  background.rememberContext(
    {
      metadata: dcolMeta,
      pageUrl: 'https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567',
      downloadUrl: downloadUrl,
      capturedAt: now,
    },
    { tab: { id: 5 }, frameId: 0 },
  );

  // 2. 뷰어 창에서 실제 다운로드 시뮬레이션
  const entry = background.chooseContextEntry(
    {
      tabId: 9, // 다른 탭 (새 창)
      url: 'https://viewer.dcollection.net/streamdocs/view/sd;streamdocsId=72059375539019568',
      filename: 'originalViewer.pdf',
    },
    now + 500,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, '인공지능을 활용한 매장유산 분포 예측 통합 연구');
});

it('background passes through archreport-hosted archive downloads', () => {
  background._state.reset();
  for (const url of [
    'https://www.cihc.or.kr/archive/prog/archiveCate/kor/03/download.do?groupNo=20244',
    'https://www.iha.go.kr/service/get_item_filedownload.ajax?item_rowid=96455',
    'https://digital.khs.go.kr/report/filedownload.do?id=12345',
  ]) {
    assert.ok(background.isBlacklistedDownload({ url, filename: 'report.pdf' }), url);
    assert.ok(!background.isPotentialPaperDownload({ url, filename: 'report.pdf' }), url);
  }
});

it('background passes through archreport downloads', () => {
  background._state.reset();
  assert.ok(
    background.isBlacklistedDownload({
      url: 'https://www.e-minwon.go.kr/download/file',
      filename: 'report.pdf',
    }),
  );
  assert.ok(
    !background.isPotentialPaperDownload({
      url: 'https://www.e-minwon.go.kr/download/file',
      filename: 'report.pdf',
    }),
  );
  assert.ok(
    background.isBlacklistedDownload({
      url: 'https://example.test/report.pdf',
      byExtensionName: '국가유산 보고서 파일명 정리',
    }),
  );
  assert.ok(
    !background.isPotentialPaperDownload({
      url: 'https://example.test/report.pdf',
      byExtensionName: '국가유산 보고서 파일명 정리',
    }),
  );
  assert.ok(
    !background.isBlacklistedDownload({
      url: 'https://www.riss.kr/search/detail/DetailView.do',
      filename: 'paper.pdf',
    }),
  );
  assert.ok(
    background.isPotentialPaperDownload({
      url: 'https://www.riss.kr/search/detail/DetailView.do',
      filename: 'paper.pdf',
    }),
  );
});

it('background does not treat ordinary downloads as paper downloads with pending context', () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1',
      downloadUrl: 'https://www.riss.kr/link?id=T123',
      capturedAt: now,
    },
    { tab: { id: 9 }, frameId: 0 },
  );

  assert.ok(
    !background.isPotentialPaperDownload({
      tabId: 9,
      url: 'https://example.com/downloads/scienceon-report.pdf',
      referrer: 'https://example.com/',
      filename: 'scienceon-report.pdf',
    }),
  );

  assert.ok(
    !background.isPotentialPaperDownload({
      tabId: 9,
      url: 'https://www.naver.com/files/manual.pdf',
      referrer: 'https://www.naver.com/',
      filename: 'manual.pdf',
    }),
  );
});

it('background ignores blacklisted site downloads', () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://portal.nrich.go.kr/page',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 8 }, frameId: 0 },
  );

  background.findContextEntry(
    {
      tabId: 8,
      url: 'https://portal.nrich.go.kr/download/pdf',
      filename: 'report.pdf',
    },
    (entry) => {
      assert.equal(entry, null);
    },
  );
});

it('hasContextMetadata filters out polluted author lists containing organizations', () => {
  // 정상 데이터
  assert.ok(
    hasContextMetadata({
      metadata: {
        authors: ['김영희', '박철수'],
        titleMain: '정상 논문 제목',
      },
    }),
  );

  // 비정상 데이터: 저자명 총합 40자 초과
  assert.ok(
    !hasContextMetadata({
      metadata: {
        authors: [
          '한국전통문화대학교 국립고궁박물관 국립무형유산원 국립문화유산연구원 국립해양유산연구소 궁능유적본부',
        ],
        titleMain: '오염된 논문 제목',
      },
    }),
  );

  // 비정상 데이터: 저자명에 기관 키워드 2개 이상 포함
  assert.ok(
    !hasContextMetadata({
      metadata: {
        authors: ['서울시립대학교', '국립문화유산연구원'],
        titleMain: '오염된 논문 제목',
      },
    }),
  );
});

it('background matches context even after 15 minutes', () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO201020733098474',
      downloadUrl: '',
      capturedAt: now - 15 * 60 * 1000, // 15분 전
    },
    { tab: { id: 10 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: 10,
      url: 'https://scienceon.kisti.re.kr/commons/util/originalView.do',
      filename: 'download.pdf',
    },
    now,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain);
});

it('background matches sameKnownPaperHost with relaxed subdomains', () => {
  background._state.reset();
  const now = Date.now();

  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?cn=JAKO201020733098474',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 11 }, frameId: 0 },
  );

  // 다운로드 서버가 서브도메인이 다른 'pdf.scienceon.kisti.re.kr' 등일 때
  const entry = background.chooseContextEntry(
    {
      tabId: 11,
      url: 'https://pdf.scienceon.kisti.re.kr/commons/util/originalView.do',
      filename: 'download.pdf',
    },
    now + 100,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain);
});

it('viewer page matches download using tabId thanks to initial context', () => {
  background._state.reset();
  const now = Date.now();

  // 뷰어 페이지가 로드되었을 때 (content.js 시뮬레이션)
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://scienceon.kisti.re.kr/commons/util/originalView.do?cn=JAKO201020733098474',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 15 }, frameId: 0 },
  ); // tabId는 15

  // 뷰어 탭 내부에서 PDF 다운로드 클릭 시 (tabId는 15)
  const entry = background.chooseContextEntry(
    {
      tabId: 15,
      url: 'https://scienceon.kisti.re.kr/commons/util/pdfDownload.do',
      filename: 'download.pdf',
    },
    now + 500,
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain);
});

it('tabs openerTabId relation copies parent context to viewer tab', () => {
  background._state.reset();
  const now = Date.now();

  // 1. 상세페이지 탭(ID: 20)에서 서지 정보가 등록됨
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=000001234567',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 20 }, frameId: 0 },
  );

  // 2. 부모 탭(ID: 20)에 의해 새 뷰어 탭(ID: 25)이 열렸을 때 (탭 관계 이벤트 전파 시뮬레이션)
  background.handleTabRelation({
    id: 25,
    url: 'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=144116969580369159',
    openerTabId: 20,
  });

  // 3. 자식 뷰어 탭(ID: 25)에서 PDF 다운로드 시뮬레이션
  const entry = background.chooseContextEntry(
    {
      tabId: 25,
      url: 'https://viewer.dcollection.net/streamdocs/view/sd;streamdocsId=144116969580369159',
      filename: 'download.pdf',
    },
    now + 500,
  );

  // 4. 동일 탭 매칭(tabId: 25)을 통해 매칭 성공하고 부모 탭의 정보 복구 확인
  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain);
});

it('viewer tab opened long after the detail page loaded still gets the parent paper', () => {
  // 상세페이지를 한참 읽다가 원문보기(새 탭)를 누르는 게 보통이다. 예전에는 부모 정보가
  // 5초보다 오래되면 버려서 이름이 안 바뀌었다.
  background._state.reset();
  const now = Date.now();
  const parentMeta = Object.assign({}, fullMeta, { titleMain: '오래 읽은 부모 논문', source: 'dCollection' });
  background.rememberContext(
    {
      metadata: parentMeta,
      pageUrl: 'https://snu.dcollection.net/jsp/common/DcSearchSetLink.jsp?sItemId=old-paper',
      downloadUrl: '',
      capturedAt: now - 5 * 60 * 1000,
    },
    { tab: { id: 30 }, frameId: 0 },
  );

  background.handleTabRelation({
    id: 31,
    url: 'https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=new-paper',
    openerTabId: 30,
  });

  const entry = background.chooseContextEntry(
    {
      tabId: 31,
      url: 'https://viewer.dcollection.net/streamdocs/view/sd;streamdocsId=new-paper',
      filename: 'download.pdf',
    },
    now + 500,
  );
  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, '오래 읽은 부모 논문');
});

it('parent context captured after the viewer opened is not used for that viewer', () => {
  // 뷰어를 연 뒤 부모 탭에서 다른 논문으로 옮겨 갔다면, 뷰어에서 받은 파일은 처음 논문이다.
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: Object.assign({}, fullMeta, { titleMain: '뷰어를 연 논문' }),
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
      downloadUrl: '',
      capturedAt: now - 60000,
    },
    { tab: { id: 40 }, frameId: 0 },
  );
  background.handleTabRelation({ id: 41, url: 'https://viewer.example.test/view', openerTabId: 40 });
  background.rememberContext(
    {
      metadata: Object.assign({}, fullMeta, { titleMain: '나중에 본 다른 논문' }),
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=B2',
      downloadUrl: '',
      capturedAt: now + 30000,
    },
    { tab: { id: 40 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: 41,
      url: 'https://viewer.example.test/download',
      filename: 'download.pdf',
    },
    now + 40000,
    { activeTabIds: [41], focusedTabId: 41 },
  );
  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, '뷰어를 연 논문');
});

it('background sanitizes contexts whose title is site UI text', () => {
  background._state.reset();
  const junk = (title: string) => ({
    metadata: { titleMain: title, authors: ['홍길동'], year: '2024', source: 'KCI' },
    pageUrl: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1',
    source: 'KCI',
    capturedAt: Date.now(),
  });

  background.rememberContext(junk('논문 검색'), null);
  background.rememberContext(junk('상세 검색'), null);
  assert.equal(background._state.pendingContexts.length, 2);
  assert.equal(background._state.pendingContexts[0]?.context.metadata?.titleMain, '');
  assert.equal(background._state.pendingContexts[1]?.context.metadata?.titleMain, '');

  background.rememberContext(junk('백제 한성기 몽촌토성의 성격과 기능'), null);
  assert.equal(background._state.pendingContexts[2]?.context.metadata?.titleMain, '백제 한성기 몽촌토성의 성격과 기능');
});

// ── 파일명 바이트 길이 상한 (macOS/리눅스 255바이트 제한) ──

// ── 포커스된 창 / 활성 탭 게이트 (창 간 오염 방지) ──

it('low-confidence fallback rejects a context from a non-active tab', () => {
  background._state.reset();
  const now = Date.now();

  // 다른 창에 열어둔 논문 상세 페이지 (탭 7)
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 7 }, frameId: 0 },
  );

  // tabId를 잃은 뷰어 다운로드. 포커스 정보가 없으면 기존대로 이 컨텍스트를 집는다.
  const withoutFocus = background.chooseContextEntry(
    {
      tabId: -1,
      url: 'https://www.riss.kr/pdf/viewer/download.do',
      filename: 'download.pdf',
    },
    now + 1000,
  );
  assert.ok(withoutFocus, '포커스 정보가 없으면 기존 동작을 유지한다');

  // 같은 상황에서 탭 7이 활성 탭이 아니면 폴백을 거부해야 한다
  background._state.reset();
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 7 }, frameId: 0 },
  );

  const withFocus = background.chooseContextEntry(
    {
      tabId: -1,
      url: 'https://www.riss.kr/pdf/viewer/download.do',
      filename: 'download.pdf',
    },
    now + 1000,
    { activeTabIds: [9], focusedTabId: 9 },
  );
  assert.equal(withFocus, null, '다른 창의 컨텍스트는 저신뢰 폴백에서 제외한다');
});

it('focused tab wins over another active tab on equal evidence', () => {
  background._state.reset();
  const now = Date.now();

  const otherMeta = Object.assign({}, fullMeta, { titleMain: '다른 창에 열어둔 논문' });
  background.rememberContext(
    {
      metadata: otherMeta,
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=other',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 4 }, frameId: 0 },
  );
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=focused',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 5 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: -1,
      url: 'https://www.riss.kr/pdf/viewer/download.do',
      filename: 'download.pdf',
    },
    now + 1000,
    { activeTabIds: [4, 5], focusedTabId: 5 },
  );

  assert.ok(entry);
  assert.equal(entry.context.metadata?.titleMain, fullMeta.titleMain, '지금 보고 있는 창의 논문이 선택돼야 한다');
});

it('same-tab match still wins regardless of focus info', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      downloadUrl: 'https://example.test/article.pdf',
      originalFilename: 'article.pdf',
      capturedAt: now,
    },
    { tab: { id: 3 }, frameId: 0 },
  );

  const entry = background.chooseContextEntry(
    {
      tabId: 3,
      url: 'https://example.test/article.pdf',
      filename: 'article.pdf',
    },
    now + 50,
    { activeTabIds: [99], focusedTabId: 99 },
  );

  assert.ok(entry, '같은 탭에서 시작한 다운로드는 포커스와 무관하게 매칭된다');
});

// ── 닫힌 탭 컨텍스트 정리 ──

it("forgetTabContexts drops only the closed tab's contexts", () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 1 }, frameId: 0 },
  );
  background.rememberContext(
    {
      metadata: fullMeta,
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 2 }, frameId: 0 },
  );
  assert.equal(background._state.pendingContexts.length, 2);

  background.forgetTabContexts(1);
  assert.equal(background._state.pendingContexts.length, 1);
  assert.equal(background._state.pendingContexts[0]?.tabId, 2);

  background.forgetTabContexts(-1);
  assert.equal(background._state.pendingContexts.length, 1, '잘못된 탭 ID는 무시한다');
});

// ── BibTeX / RIS 파싱 (사이트가 제공하는 정규 서지) ──

// ── DOI ──

// ── Crossref ──

it('crossref only fills blanks and never overwrites site values', () => {
  // 국내 논문은 Crossref에 영문 제목만 있는 경우가 많아, 사이트가 준
  // 한글 값을 덮으면 오히려 나빠진다.
  const meta = {
    authors: ['김영희'],
    titleMain: '근대 문학의 매체성',
    journalName: '한국문학연구',
    volume: '',
    year: '',
  };
  const changed = background.mergeCrossrefIntoMetadata(meta, {
    authors: ['Younghee Kim'],
    titleMain: 'Mediality of Modern Literature',
    journalName: 'Korean Literature Studies',
    volume: '42',
    year: '2025',
  });

  assert.ok(changed);
  assert.deepEqual(meta.authors, ['김영희'], '저자는 유지');
  assert.equal(meta.titleMain, '근대 문학의 매체성', '한글 제목은 유지');
  assert.equal(meta.journalName, '한국문학연구', '한글 학술지명은 유지');
  assert.equal(meta.volume, '42', '빈 칸은 채운다');
  assert.equal(meta.year, '2025', '빈 칸은 채운다');
});

it('crossref lookup is skipped without a doi or when nothing is missing', () => {
  assert.equal(background.contextNeedsCrossref({ doi: '', journalName: '' }), false);
  assert.equal(background.contextNeedsCrossref(null), false);
  assert.equal(
    background.contextNeedsCrossref({
      doi: '10.1/x',
      authors: ['김영희'],
      journalName: '학술지',
      year: '2025',
      volume: '1',
      pageFirst: '1',
    }),
    false,
    '빠진 칸이 없으면 조회하지 않는다',
  );
  assert.equal(background.contextNeedsCrossref({ doi: '10.1/x', journalName: '' }), true);
});

// ── 하위 폴더 저장 ──

// ── 서지 내보내기 생성 ──

it('crossref does not re-query the same doi in a short window', () => {
  const now = Date.now();
  const doi = `10.1234/guard-${now}`;
  assert.equal(background.shouldQueryCrossref(doi, now), true, '첫 조회는 허용');
  assert.equal(background.shouldQueryCrossref(doi, now + 1000), false, '곧바로 재조회하지 않는다');
  assert.equal(background.shouldQueryCrossref(doi, now + 11 * 60 * 1000), true, '시간이 지나면 다시 조회');
});

it('our own .bib/.ris exports are never renamed', () => {
  // 팝업 내보내기가 시작한 다운로드에 논문 파일명을 다시 씌우면 확장자가 어긋난다.
  (globalThis as Record<string, unknown>).chrome = { runtime: { id: 'self-extension-id' } };
  try {
    assert.equal(
      background.isPotentialPaperDownload({
        url: 'blob:chrome-extension://self-extension-id/abc',
        referrer: 'https://www.riss.kr/search/detail/DetailView.do',
        filename: '김영희, 2025, 제목.bib',
        byExtensionId: 'self-extension-id',
      }),
      false,
    );

    // 다른 출처의 학술 다운로드는 그대로 처리한다
    assert.equal(
      background.isPotentialPaperDownload({
        url: 'https://www.riss.kr/pdf/download.do',
        filename: 'download.pdf',
      }),
      true,
    );
  } finally {
    delete (globalThis as Record<string, unknown>).chrome;
  }
});

// ── 0.2.0: 접근 경로와 무관한 매칭 ──

it("the download's tab is found without a tabId (Chrome's DownloadItem has none)", () => {
  background._state.reset();
  const now = Date.now();
  // 원문보기 팝업(탭 41)이 상세페이지 탭(40)에서 열렸고, 팝업 안에서 받았다.
  background.rememberContext(
    {
      metadata: Object.assign({}, fullMeta, { titleMain: '부모 탭의 논문' }),
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
      downloadUrl: '',
      capturedAt: now - 60000,
    },
    { tab: { id: 40 }, frameId: 0 },
  );
  background.handleTabRelation({ id: 41, openerTabId: 40 });
  background.recordTabTop(41, 'https://www.dbpia.co.kr/pdf/pdfView.do?nodeId=NODE1', now - 1000);
  const viewerDownload = {
    url: 'https://www.dbpia.co.kr/pdf/download.do?nodeId=NODE1',
    referrer: 'https://www.dbpia.co.kr/pdf/pdfView.do?nodeId=NODE1',
    filename: 'NODE1.pdf',
  };
  assert.equal(background.resolveDownloadTabId(viewerDownload), 41);

  // 2.10b(PLAN.md S8.4): 원본은 webNavigation 이동 기록으로 "다운로드 주소로 막 이동한 탭"도 찾았다(recordNavigation).
  // 권한을 빼며 그 기록이 없어졌다. 출처가 없고 탭 주소와도 맞지 않으면 탭을 정하지 않는다.
  assert.equal(
    background.resolveDownloadTabId({
      url: 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1',
      referrer: '',
    }),
    -1,
  );
});

it('wrapped KCI ids match and RISS uses control_no instead of the material-type code', () => {
  assert.equal(
    background.extractPaperId('https://www.kci.go.kr/x/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=ART1'),
    'artiId:ART1',
  );
  assert.equal(
    background.extractPaperId(
      'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=abc',
    ),
    'control_no:abc',
  );
});

it('a download pointing at a different paper id never takes this context', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl:
        'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART1',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 5 }, frameId: 0 },
  );
  assert.equal(
    background.chooseContextEntry(
      {
        tabId: 5,
        url: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=ART2',
        filename: 'ART2.pdf',
      },
      now + 100,
    ),
    null,
  );
});

it('same tab moved to an unrelated site: its downloads keep their own names', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: fullMeta,
      pageUrl:
        'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART1',
      downloadUrl: '',
      capturedAt: now,
    },
    { tab: { id: 6 }, frameId: 0 },
  );
  assert.equal(
    background.isPotentialPaperDownload({
      tabId: 6,
      url: 'https://www.example-blog.com/manual.pdf',
      referrer: 'https://www.example-blog.com/post',
      filename: 'manual.pdf',
      mime: 'application/pdf',
    }),
    false,
  );
  // 같은 탭에서 출처를 모르는 문서(주소 직접 입력, PDF 뷰어 저장)는 논문으로 본다.
  assert.equal(
    background.isPotentialPaperDownload({
      tabId: 6,
      url: 'https://cdn.publisher.example/files/123.pdf',
      referrer: '',
      filename: '123.pdf',
      mime: 'application/pdf',
    }),
    true,
  );
});

// ── 0.2.1: 다인 공저, 뷰어 재사용, JSON-LD @graph, 학위논문 BibTeX 정합성 ──

it('many co-authors pass validation and abbreviate to et al. in Korean while exports keep all authors', () => {
  const twelveAuthors = [
    '장재원',
    '노지애',
    '김현중',
    '홍정수',
    '배영춘',
    '김동진',
    '이민수',
    '박서연',
    '최우진',
    '정하늘',
    '강현우',
    '윤지후',
  ];
  const manyMeta = Object.assign({}, fullMeta, { authors: twelveAuthors });
  assert.equal(hasContextMetadata({ metadata: manyMeta }), true);
  assert.equal(citation.joinAuthors(twelveAuthors), '장재원 외 11명');
  const rendered = filename.renderFilename(manyMeta, filename.safeSettings(), { filename: 'paper.pdf' });
  assert.ok(rendered.startsWith('장재원 외 11명, 2025,'));
  // BibTeX / RIS 내보내기는 모든 저자를 보존해야 한다.
  assert.ok(renderPaperBibtex(manyMeta).includes('윤지후'));
  assert.ok(renderPaperRis(manyMeta).includes('AU  - 윤지후'));

  const westernCoauthors = ['Christopher Alexander', 'Elizabeth Montgomery', 'Benjamin Franklin'];
  assert.equal(
    hasContextMetadata({
      metadata: { authors: westernCoauthors, titleMain: 'Architectural Patterns' },
    }),
    true,
  );
});

it('viewer popup can download multiple times from the same parent paper without leaking to unrelated fallback', () => {
  background._state.reset();
  const now = Date.now();
  background.rememberContext(
    {
      metadata: Object.assign({}, fullMeta, { titleMain: '재시도 테스트 논문' }),
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
      downloadUrl: '',
      capturedAt: now - 2000,
    },
    { tab: { id: 40 }, frameId: 0 },
  );
  background.handleTabRelation({ id: 41, openerTabId: 40 });

  const first = background.chooseContextEntry(
    {
      tabId: 41,
      url: 'https://www.dbpia.co.kr/pdf/download.do?nodeId=N1',
      filename: 'N1.pdf',
    },
    now,
  );
  const second = background.chooseContextEntry(
    {
      tabId: 41,
      url: 'https://www.dbpia.co.kr/pdf/download.do?nodeId=N1_appendix',
      filename: 'N1_appendix.hwp',
    },
    now + 1000,
  );
  assert.ok(first && first.context.metadata?.titleMain === '재시도 테스트 논문');
  assert.ok(second && second.context.metadata?.titleMain === '재시도 테스트 논문');

  // 이미 소비된 컨텍스트는 탭·ID·URL 근거가 전혀 없는 다른 탭의 저신뢰 시간 폴백에는 다시 쓰이지 않는다.
  const unrelatedViewer = background.chooseContextEntry(
    {
      tabId: 99,
      url: 'https://viewer.example.test/download',
      filename: 'other.pdf',
    },
    now + 1500,
  );
  assert.equal(unrelatedViewer, null);
});

it('KCI 리디렉션 뒤 최종 URL에 artiId가 없어도 원래 요청과 다른 논문은 쓰지 않는다', () => {
  background._state.reset();
  const now = Date.now();
  const pageUrl =
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART003238966';
  background.rememberContext(
    { pageUrl, metadata: { ...fullMeta, pageUrl, source: 'KCI' }, capturedAt: now },
    { tab: { id: 3 }, frameId: 0 },
  );
  const item = {
    tabId: 3,
    url: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteServHistIFrame.kci?sereArticleSearchBean.artiId=ART003238973&sereArticleSearchBean.orteFileId=KCI_FI003238973',
    finalUrl:
      'https://www.kci.go.kr/kciportal/co/download/popup/poDownload.kci?storFileBean.orteFileId=KCI_FI003238973',
    referrer: pageUrl.replace('ART003238966', 'ART003238973'),
    filename: 'KCI_FI003238973.pdf',
  };
  assert.equal(background.chooseContextEntry(item, now + 50), null);
  assert.ok(background.chooseContextEntry({ ...item, url: pageUrl }, now + 100));
});

it('PDF 주소에 ID가 없고 실제 출발 페이지의 논문 ID가 다르면 직전 탭의 서지를 쓰지 않는다', () => {
  background._state.reset();
  const now = Date.now();
  const pageUrl =
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART1';
  background.rememberContext(
    { pageUrl, metadata: { ...fullMeta, pageUrl, source: 'KCI' }, capturedAt: now },
    { tab: { id: 3 }, frameId: 0 },
  );
  const item = {
    url: 'https://www.kci.go.kr/sample.pdf',
    referrer: pageUrl.replace('ART1', 'ART2'),
    filename: 'sample.pdf',
  };
  assert.equal(background.chooseContextEntry(item, now + 50), null);
  assert.ok(background.chooseContextEntry({ ...item, referrer: pageUrl }, now + 100));
});
