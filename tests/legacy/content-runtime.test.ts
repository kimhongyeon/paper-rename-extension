// 1단계 이식 테스트. 원본: legacy-paper/tests/runtime.test.cjs 중 콘텐츠 스크립트를 쓰는 6개.
// 원본은 linkedom 문서와 vm 컨텍스트에 manifest의 스크립트들을 차례로 실행했다.
// 여기서는 happy-dom 전역 문서를 바꾸고 startPaperContent()를 부른다. 타이머는 가짜 타이머로 원본처럼
// "예약된 것을 한 번씩" 실행한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, it as test, vi } from 'vitest';
import { registeredMatchPatterns } from '../../src/core/sites/registry';
import { isAcademicSite, isKnownAcademicSite, setAllowedSites } from '../../src/core/sites/site-policy';
import contentScript from '../../src/entrypoints/content';
import { startPaperContent } from '../../src/core/capture/paper-content';
import { createWorker as createLegacyWorker, type Loose, type Worker, type WorkerOptions } from '../helpers/worker';

const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function createWorker(_root: string, options?: WorkerOptions) {
  const worker = createLegacyWorker(options);
  workers.push(worker);
  return worker;
}
const root = '.';
const t = { after(_fn: () => void) {} };

function parseHTML(html: string) {
  const document = new DOMParser().parseFromString(html, 'text/html');
  return { document, window: document.defaultView };
}

function loadDocument(html: string, url: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  // happy-dom은 문서 루트 교체를 거부한다. head·body의 자식을 바꿔 넣는다.
  document.head.replaceChildren(...[...parsed.head.childNodes].map((node) => document.importNode(node, true)));
  document.body.replaceChildren(...[...parsed.body.childNodes].map((node) => document.importNode(node, true)));
}

function content(html: string, url: string, options: { afterLoad?: (doc: Document) => void } = {}) {
  loadDocument(html, url);
  const messages: Loose[] = [];
  const listeners: Loose[] = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'arbitrary-local-id',
      sendMessage(message: Loose, cb?: () => void) {
        messages.push(message);
        cb?.();
      },
      onMessage: {
        addListener(fn: Loose) {
          listeners.push(fn);
        },
      },
    },
  });
  vi.useFakeTimers();
  startPaperContent();
  if (options.afterLoad) options.afterLoad(document);
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  return { document, messages, listeners };
}

const meta = {
  authors: ['홍길동'],
  year: '2025',
  titleMain: '학교 프록시를 통한 논문 다운로드',
  journalName: '학술지',
  source: 'unknown',
};
function seed(worker: Worker, context: Record<string, unknown>, frameId = 0) {
  worker.message(
    { type: 'paper-rename-download-context', context: { metadata: meta, capturedAt: Date.now(), ...context } },
    { tab: { id: 22 }, frameId },
  );
}
const html = `<!doctype html><html><head><title>논문 제목</title>
<meta name="citation_title" content="학교 프록시를 통한 논문 다운로드">
<meta name="citation_author" content="홍길동"><meta name="citation_publication_date" content="2025">
<meta name="citation_journal_title" content="학술지"><meta name="citation_pdf_url" content="/pdf/123">
</head><body><a href="/pdf/123">PDF 다운로드</a></body></html>`;

test('opaque university proxy with scholarly meta tags publishes usable download context', async () => {
  const page = content(html, 'https://opaque.proxy.any-school.edu/article/123');
  assert.equal(page.messages.length, 1);
  const captured = page.messages[0].context;
  assert.equal(captured.scholarly, true);
  assert.equal(captured.metadata.titleMain, meta.titleMain);
  assert.equal(captured.downloadUrl, 'https://opaque.proxy.any-school.edu/pdf/123');
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  seed(worker, captured, 7);
  const [result] = await worker.download({
    id: 1,
    url: captured.downloadUrl,
    filename: 'download.pdf',
    mime: 'application/pdf',
  });
  assert.ok(result.filename.includes(meta.titleMain));
  assert.ok(
    worker.external.every(
      ([id, message]) => /^[a-p]{32}$/.test(id) && message.protocol === 'kr-download-filename-coop',
    ),
  );
});
test('unknown publisher in HTTP iframe can be read by popup through its tab cache', () => {
  const page = content(html, 'http://journal.proxy.different-college.edu/article/123');
  assert.equal(page.messages.length, 1);
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  seed(worker, page.messages[0].context, 4);
  const info = worker.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 });
  assert.equal(info.academic, true);
  assert.equal(info.metadata.titleMain, meta.titleMain);
  assert.equal(worker.message({ type: 'paper-rename-get-tab-page-info', tabId: 23 }).success, false);
  // 원본은 manifest.json의 content_scripts[0]을 봤다. 이제는 엔트리포인트 정의를 본다.
  const script = contentScript;
  assert.ok(script.allFrames && script.matchAboutBlank && script.matchOriginAsFallback);
  // 2.10(PLAN.md S8.5): 원본은 모든 http 페이지에 들어갔다(matches에 'http://*/*').
  // 이제 manifest로는 등록 사이트에만 들어가고, 이런 출판사는 사용자가 허용해야 등록 스크립트로 들어간다.
  // 위의 추출·탭 캐시 동작은 허용된 사이트에서 그대로다.
  const matches: string[] = Array.isArray(script.matches) ? script.matches : [];
  assert.ok(!matches.includes('http://*/*') && !matches.includes('https://*/*'));
  assert.deepEqual(script.matches, registeredMatchPatterns());
});
test('scholarly JSON-LD on an unknown publisher is accepted, news Article is not', () => {
  const make = (type: string) =>
    `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': type, headline: meta.titleMain, author: { '@type': 'Person', name: '홍길동' }, datePublished: '2025', isPartOf: { name: '학술지' } })}</script></head><body></body></html>`;
  assert.equal(content(make('ScholarlyArticle'), 'https://opaque.school.example/paper/1').messages.length, 1);
  assert.equal(content(make('Article'), 'https://news.example/article/1').messages.length, 0);
});
test('ordinary pages, portal login screens and report pages never publish paper contexts', () => {
  assert.equal(
    content(
      '<html><head><title>일반 문서</title><meta property="og:title" content="일반 문서"></head><body>Hello</body></html>',
      'https://ordinary.example/page',
    ).messages.length,
    0,
  );
  assert.equal(content(html, 'https://portal.any-school.edu/login').messages.length, 0);
  assert.equal(content(html, 'https://www.heritage.go.kr/article/123').messages.length, 0);
});
test('late scholarly metadata starts capture without school-domain configuration', () => {
  const page = content(
    '<html><head><title>Loading</title></head><body></body></html>',
    'https://opaque.other.edu/article/123',
    {
      afterLoad(doc: Document) {
        // 원본: doc.head.innerHTML = parseHTML(html).document.head.innerHTML. 같은 결과를 DOM API로 만든다.
        doc.head.replaceChildren(
          ...[...parseHTML(html).document.head.childNodes].map((node) => doc.importNode(node, true)),
        );
      },
    },
  );
  assert.equal(page.messages.length, 1);
  assert.equal(page.messages[0].context.metadata.titleMain, meta.titleMain);
});
test('non-scholarly pages never start the soft-navigation polling interval', () => {
  loadDocument('<html><head><title>일반 포털</title></head><body>안녕하세요</body></html>', 'https://www.example.com/');
  const intervals = vi.spyOn(globalThis, 'setInterval');
  vi.stubGlobal('chrome', { runtime: { id: 'test-id', sendMessage() {}, onMessage: { addListener() {} } } });
  vi.useFakeTimers();
  startPaperContent();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  assert.equal(intervals.mock.calls.length, 0);
});

// ── 2.4(PLAN.md S3, S10): 상세 페이지는 콘텐츠 스크립트가 같은 출처로만 가져와 DOMParser로 읽는다 ──
const DCOLLECTION_DETAIL = fs.readFileSync('e2e/fixtures/dcollection.html', 'utf8');
function startOn(html: string, url: string) {
  loadDocument(html, url);
  const messages: Loose[] = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'arbitrary-local-id',
      sendMessage(message: Loose, cb?: () => void) {
        messages.push(message);
        cb?.();
      },
      onMessage: { addListener() {} },
    },
  });
  // 링크를 눌러도 happy-dom이 실제로 이동하지 않게 막는다(콘텐츠 스크립트의 캡처 단계 리스너는 먼저 돈다).
  document.addEventListener('click', (event) => event.preventDefault());
  startPaperContent();
  return messages;
}
function click(selector: string) {
  document.querySelector(selector)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

test('dCollection list click fetches the same-origin detail page and sends its metadata', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    text: async () => DCOLLECTION_DETAIL,
  }));
  vi.stubGlobal('fetch', fetchMock);
  const messages = startOn(
    '<html><head><title>dCollection 검색</title></head><body><ul><li><a id="pdf" href="/public_resource/pdf/200000611177_20260616105509.pdf">원문보기</a></li></ul></body></html>',
    'https://scholar.dcollection.net/srch/srchList?query=x',
  );
  click('#pdf');
  await vi.waitFor(() =>
    assert.ok(messages.some((m) => m.context && m.context.pageUrl.endsWith('/srch/srchDetail/200000611177'))),
  );
  assert.equal(fetchMock.mock.calls[0]?.[0], 'https://scholar.dcollection.net/srch/srchDetail/200000611177');
  assert.equal(fetchMock.mock.calls[0]?.[1]?.credentials, 'same-origin');
  const enriched = messages.find(
    (m) => m.context && m.context.pageUrl.endsWith('/srch/srchDetail/200000611177'),
  ).context;
  assert.equal(enriched.metadata.titleMain, '경운궁 흥덕전의 조영 및 사용 연혁과 설행된 의례의 특징');
  assert.equal(
    enriched.downloadUrl,
    'https://scholar.dcollection.net/public_resource/pdf/200000611177_20260616105509.pdf',
  );
  assert.equal(enriched.source, 'dCollection');
});

test('detail pages on another origin are never fetched, and oversized responses are ignored', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    text: async () => 'x'.repeat(2_000_001),
  }));
  vi.stubGlobal('fetch', fetchMock);
  // RISS 목록에서 다른 출처의 상세 링크: 가져오지 않는다
  startOn(
    `<html><head><title>RISS 검색</title></head><body><div class="srchResultListW"><ul><li>
      <p class="title"><a href="https://other.example/search/detail/DetailView.do?p_mat_type=1&control_no=X">백제 토기 연구</a></p>
      <p class="etc"><span>홍길동</span><span>백제학회</span><span>2024</span></p>
      <a id="dl" href="https://www.riss.kr/search/download/FullTextDownload.do?control_no=X">원문 다운로드</a>
    </li></ul></div></body></html>`,
    'https://www.riss.kr/search/Search.do?query=x',
  );
  click('#dl');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(fetchMock.mock.calls.every(([url]) => !String(url).startsWith('https://other.example')));
  // dCollection 상세 응답이 너무 크면 쓰지 않는다
  fetchMock.mockClear();
  const messages = startOn(
    '<html><head><title>dCollection 검색</title></head><body><a id="pdf" href="/public_resource/pdf/200000611179_1.pdf">원문보기</a></body></html>',
    'https://scholar.dcollection.net/srch/srchList?query=y',
  );
  click('#pdf');
  await vi.waitFor(() => assert.ok(fetchMock.mock.calls.length > 0));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(!messages.some((m) => m.context && String(m.context.pageUrl).includes('/srch/srchDetail/')));
});

// ── 2.11(PLAN.md S10): 쿠키를 싣는 상세 페이지 요청을 더 좁힌다 ──
function rissRow(detailHref: string) {
  return `<html><head><title>RISS 검색</title></head><body><div class="srchResultListW"><ul><li>
      <p class="title"><a href="${detailHref}">백제 토기 연구</a></p>
      <p class="etc"><span>홍길동</span><span>백제학회</span><span>2024</span></p>
      <a id="dl" href="https://www.riss.kr/search/download/FullTextDownload.do?control_no=X">원문 다운로드</a>
    </li></ul></div></body></html>`;
}

test('a RISS row link to a same-origin non-detail path is never fetched with cookies', async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    text: async () => DCOLLECTION_DETAIL,
  }));
  vi.stubGlobal('fetch', fetchMock);
  startOn(rissRow('/member/logout.do?next=DetailView.do&p_mat_type=1'), 'https://www.riss.kr/search/Search.do?query=x');
  click('#dl');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fetchMock.mock.calls.length, 0);
});

test('detail responses that redirected elsewhere or are not HTML are ignored', async () => {
  // 앞 테스트에서 시작한 콘텐츠 스크립트도 같은 문서에 남아 있어, 시나리오마다 다른 항목 번호를 쓴다(가져오기 기억이 섞이지 않게).
  const cases = [
    { id: '200000611180', url: 'https://sso.example/login', type: 'text/html' },
    {
      id: '200000611181',
      url: 'https://scholar.dcollection.net/srch/srchDetail/200000611181',
      type: 'application/json',
    },
  ];
  for (const { id, url, type } of cases) {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      url,
      headers: new Headers({ 'content-type': type }),
      text: async () => DCOLLECTION_DETAIL,
    }));
    vi.stubGlobal('fetch', fetchMock);
    const messages = startOn(
      `<html><head><title>dCollection 검색</title></head><body><a id="pdf" href="/public_resource/pdf/${id}_1.pdf">원문보기</a></body></html>`,
      `https://scholar.dcollection.net/srch/srchList?query=${id}`,
    );
    click('#pdf');
    await vi.waitFor(() => assert.ok(fetchMock.mock.calls.length > 0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(!messages.some((m) => m.context && String(m.context.pageUrl).includes(`/srch/srchDetail/${id}`)), url);
  }
});

// ── 2.10 리뷰: 사용자가 허용한 일반 사이트도 서지 근거가 있어야 논문 페이지다 ──
test('allowed generic site needs scholarly metadata; allowing does not make title-only pages papers', () => {
  setAllowedSites([{ origin: 'https://viewer.publisher.example', kind: 'site' }]);
  const titleOnly =
    '<html><head><title>Document Viewer</title></head><body><a href="/files/doc.pdf">Download</a></body></html>';
  // 5.5: 허용 사이트의 서지가 덜 찬 페이지는 학습한 어댑터를 묻는다(paper-rename-get-user-adapter). 페이지 정보는 보내지 않는다.
  const contexts = (messages: Loose[]) => messages.filter((m) => m.type === 'paper-rename-download-context');
  assert.equal(contexts(content(titleOnly, 'https://viewer.publisher.example/view?doc=1').messages).length, 0);
  assert.equal(contexts(content(html, 'https://viewer.publisher.example/view?doc=1').messages).length, 1);
  // 등록 학술 사이트는 전과 같다.
  assert.equal(isKnownAcademicSite('https://www.riss.kr/search/detail/DetailView.do'), true);
  assert.equal(isKnownAcademicSite('https://viewer.publisher.example/view'), false);
  assert.equal(isAcademicSite('https://viewer.publisher.example/view'), true); // 다운로드 판정에는 그대로 쓴다
});
