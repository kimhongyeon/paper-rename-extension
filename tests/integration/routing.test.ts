// 두 확장이 한 확장으로 합쳐진 뒤의 다운로드 라우팅.
// 원본 legacy-paper/tests/coexistence.cjs는 "두 확장이 서로 물어 같은 이름을 제안하는지"를 설치 순서별로 봤다.
// 통합 후에는 리스너가 하나라 설치 순서가 없다. 같은 사례(아래 CASES는 원본 그대로)를 한 워커에서 확인하고,
// 한쪽 컨텍스트만 있을 때·한쪽이 꺼졌을 때·관련 없는 다운로드를 더한다(PLAN.md 6.14).
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});
function worker(options?: Parameters<typeof createWorker>[0]): Worker {
  const w = createWorker(options);
  workers.push(w);
  return w;
}

const REPORT_TITLE = '보고서 제목';
const PAPER_TITLE = '논문 제목';

function seedReport(w: Worker): void {
  w.message(
    {
      type: 'arch-report-download-context',
      context: {
        source: 'heritage',
        agency: '보고서기관',
        year: '2026',
        reportTitle: REPORT_TITLE,
        pageUrl: 'https://www.heritage.go.kr/detail',
        downloadUrl: 'https://www.heritage.go.kr/download.pdf',
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 11 }, frameId: 0 },
  );
}

function seedPaper(w: Worker, url: string): void {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { titleMain: PAPER_TITLE, authors: ['논문저자'], year: '2025' },
        pageUrl: url,
        downloadUrl: url,
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

async function download(w: Worker, url: string, tabId = 22): Promise<string | undefined> {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    url,
    finalUrl: url,
    filename: 'download.pdf',
    mime: 'application/pdf',
    tabId,
  })) as ({ filename: string } | undefined)[];
  expect(results).toHaveLength(1); // 리스너는 하나다
  return results[0]?.filename;
}

// 원본 coexistence.cjs의 사례 그대로.
const CASES: [url: string, expected: string][] = [
  ['https://www.riss.kr/download.pdf', PAPER_TITLE],
  ['https://history.seoul.go.kr/download.pdf', PAPER_TITLE],
  ['blob:https://www-riss-kr-ssl.proxy.any-school.edu/guid', PAPER_TITLE],
  ['https://opaque.proxy.other.edu/pdf/123', PAPER_TITLE],
  ['https://www.heritage.go.kr/download.pdf', REPORT_TITLE],
];

describe('통합 다운로드 라우팅', () => {
  it.each(CASES)('두 쪽 컨텍스트가 모두 있을 때 %s → %s', async (url, expected) => {
    const w = worker();
    seedReport(w);
    seedPaper(w, url);
    expect(await download(w, url)).toContain(expected);
  });

  it('보고서 사이트 다운로드는 보고서 이름', async () => {
    const w = worker();
    seedReport(w);
    expect(await download(w, 'https://www.heritage.go.kr/download.pdf', 11)).toBe('보고서기관, 2026, 보고서 제목.pdf');
  });

  it('학술 사이트 다운로드는 논문 이름', async () => {
    const w = worker();
    seedPaper(w, 'https://www.riss.kr/download.pdf');
    expect(await download(w, 'https://www.riss.kr/download.pdf')).toContain(PAPER_TITLE);
  });

  // 보고서 콘텐츠 스크립트는 국가유산 도메인 프레임에서만 돈다(원본 archreport와 같음). 프록시 프레임에서
  // 보고서 컨텍스트가 왔다면 위조이므로 받지 않는다(PLAN.md S9).
  it('보고서 프레임이 아닌 곳(학교 프록시)에서 온 보고서 컨텍스트는 받지 않는다', async () => {
    const w = worker();
    const url = 'https://www-heritage-go-kr.proxy.any.edu/download.pdf';
    w.message(
      {
        type: 'arch-report-download-context',
        context: {
          source: 'heritage',
          agency: '보고서기관',
          year: '2026',
          reportTitle: REPORT_TITLE,
          pageUrl: 'https://www-heritage-go-kr.proxy.any.edu/detail',
          downloadUrl: url,
          originalFilename: 'download.pdf',
          capturedAt: Date.now(),
        },
      },
      { tab: { id: 11 }, frameId: 0 },
    );
    const state = (w.data as { archReportDownloadState?: { pendingContexts?: unknown[] } }).archReportDownloadState;
    expect(state?.pendingContexts ?? []).toHaveLength(0);
    expect(await download(w, url, 11)).toBeUndefined();
  });

  it('관련 없는 다운로드는 이름을 바꾸지 않는다', async () => {
    const w = worker();
    seedReport(w);
    seedPaper(w, 'https://www.riss.kr/download.pdf');
    expect(await download(w, 'https://example.org/manual.pdf', 33)).toBeUndefined();
  });

  it('보고서 쪽만 꺼지면 보고서 다운로드는 그대로, 논문 다운로드는 바뀐다', async () => {
    const w = worker({ data: { archReportSettings: { enabled: false } } });
    seedReport(w);
    seedPaper(w, 'https://www.riss.kr/download.pdf');
    expect(await download(w, 'https://www.heritage.go.kr/download.pdf', 11)).toBeUndefined();
    expect(await download(w, 'https://www.riss.kr/download.pdf')).toContain(PAPER_TITLE);
  });

  it('논문 쪽만 꺼지면 논문 다운로드는 그대로, 보고서 다운로드는 바뀐다', async () => {
    const w = worker({ data: { paperRenameSettings: { enabled: false } } });
    seedReport(w);
    seedPaper(w, 'https://www.riss.kr/download.pdf');
    expect(await download(w, 'https://www.riss.kr/download.pdf')).toBeUndefined();
    expect(await download(w, 'https://www.heritage.go.kr/download.pdf', 11)).toContain(REPORT_TITLE);
  });

  it('툴바는 둘 다 꺼졌을 때만 OFF', async () => {
    const one = worker({ data: { paperRenameSettings: { enabled: false } } });
    await Promise.resolve();
    expect(one.badges.at(-1)).toBe('');
    one.dispose();
    const both = worker({
      data: { paperRenameSettings: { enabled: false }, archReportSettings: { enabled: false } },
    });
    expect(both.badges.at(-1)).toBe('OFF');
  });

  describe('허용한 프록시(PLAN.md S1, 2.2)', () => {
    const PROXY_PAGE = 'https://www-riss-kr-ssl.openlib.uos.ac.kr/search/detail/DetailView.do?control_no=PX1';
    const PROXY_DOWNLOAD =
      'https://www-riss-kr-ssl.openlib.uos.ac.kr/search/download/FullTextDownload.do?control_no=PX1';
    function seedProxyPaper(w: Worker): void {
      // 서지 메타 태그가 없는 프록시 페이지(scholarly 아님): 프록시를 허용해야만 학술 사이트로 본다.
      w.message(
        {
          type: 'paper-rename-download-context',
          context: {
            metadata: { titleMain: PAPER_TITLE, authors: ['논문저자'], year: '2025', source: 'RISS' },
            pageUrl: PROXY_PAGE,
            downloadUrl: '',
            capturedAt: Date.now(),
          },
        },
        { tab: { id: 22 }, frameId: 0 },
      );
    }

    it('허용하지 않은 프록시의 다운로드는 이름을 바꾸지 않는다', async () => {
      const w = worker();
      seedProxyPaper(w);
      expect(await download(w, PROXY_DOWNLOAD)).toBeUndefined();
    });

    it('허용한 프록시의 다운로드는 논문 이름', async () => {
      const w = worker({ data: { allowedSites: [{ origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' }] } });
      seedProxyPaper(w);
      expect(await download(w, PROXY_DOWNLOAD)).toContain(PAPER_TITLE);
    });

    it('워커가 막 깨어나 저장소가 늦어도(비동기) 허용 목록을 읽은 뒤 판정한다', async () => {
      const w = worker({
        asyncStorage: true,
        data: { allowedSites: [{ origin: 'https://*.openlib.uos.ac.kr', kind: 'proxy' }] },
      });
      seedProxyPaper(w);
      expect(await download(w, PROXY_DOWNLOAD)).toContain(PAPER_TITLE);
    });
  });
});

describe('컨텍스트 신뢰 규칙(PLAN.md S2)', () => {
  it('백그라운드 탭의 다른 사이트가 남의 파일 주소를 등록해도 그 다운로드에 이름을 붙이지 못한다', async () => {
    const w = worker();
    w.message(
      {
        type: 'paper-rename-download-context',
        context: {
          scholarly: true,
          metadata: { titleMain: '공격자가 정한 제목', authors: ['x'], year: '2020' },
          pageUrl: 'https://evil.example/page',
          downloadUrl: 'https://intranet.corp.example/files/q3.pdf',
          capturedAt: Date.now(),
        },
      },
      { tab: { id: 50 }, frameId: 0, url: 'https://evil.example/page' },
    );
    expect(await download(w, 'https://intranet.corp.example/files/q3.pdf', 60)).toBeUndefined();
  });

  it('다른 사이트가 학술 사이트 주소를 자기 주소라고 밝혀도 믿지 않는다', async () => {
    const w = worker();
    w.message(
      {
        type: 'paper-rename-download-context',
        context: {
          metadata: { titleMain: '공격자가 정한 제목', authors: ['x'], year: '2020' },
          pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=EVIL',
          downloadUrl: 'https://www.riss.kr/',
          capturedAt: Date.now(),
        },
      },
      { tab: { id: 50 }, frameId: 0, url: 'https://evil.example/page' },
    );
    expect(
      await download(w, 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=OTHER', 60),
    ).toBeUndefined();
  });

  it('등록 사이트가 밝힌 첫 화면 주소가 그 사이트의 모든 다운로드에 붙지 않는다', async () => {
    const w = worker();
    w.message(
      {
        type: 'paper-rename-download-context',
        context: {
          metadata: { titleMain: '다른 논문', authors: ['x'], year: '2020' },
          pageUrl: 'https://www.riss.kr/index.do',
          downloadUrl: 'https://www.riss.kr/',
          capturedAt: Date.now() - 60_000,
        },
      },
      { tab: { id: 50 }, frameId: 0 },
    );
    expect(
      await download(w, 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=OTHER', 60),
    ).toBeUndefined();
  });
});
