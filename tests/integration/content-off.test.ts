// 2.15(PLAN.md S15): 논문 기능이 꺼져 있으면 콘텐츠 스크립트가 정보를 보내지도, 상세 페이지를 가져오지도 않는다.
// startPaperContent()가 단 리스너는 happy-dom 문서에 남아 뒤 테스트에도 반응한다. 그래서 별도 파일에 두고,
// 꺼진 경우를 먼저, 켜진 경우를 마지막에 둔다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, it, vi } from 'vitest';
import { startPaperContent } from '../../src/core/capture/paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DCOLLECTION_DETAIL = fs.readFileSync('e2e/fixtures/dcollection.html', 'utf8');
const SCHOLARLY_PAGE = `<!doctype html><html><head><title>논문 제목</title>
<meta name="citation_title" content="학교 프록시를 통한 논문 다운로드">
<meta name="citation_author" content="홍길동"><meta name="citation_publication_date" content="2025">
<meta name="citation_journal_title" content="학술지"><meta name="citation_pdf_url" content="/pdf/123">
</head><body><a href="/pdf/123">PDF 다운로드</a></body></html>`;

function loadDocument(html: string, url: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.head.replaceChildren(...[...parsed.head.childNodes].map((node) => document.importNode(node, true)));
  document.body.replaceChildren(...[...parsed.body.childNodes].map((node) => document.importNode(node, true)));
}

function startWithSettings(
  html: string,
  url: string,
  settings: Record<string, unknown>,
  stored: Record<string, unknown> = { paperRenameSettings: settings },
) {
  loadDocument(html, url);
  const messages: unknown[] = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'arbitrary-local-id',
      sendMessage(message: unknown, cb?: () => void) {
        messages.push(message);
        cb?.();
      },
      onMessage: { addListener() {} },
    },
    storage: {
      sync: {
        get(_key: string, cb: (result: Record<string, unknown>) => void) {
          setTimeout(() => cb(stored), 0);
        },
      },
      onChanged: { addListener() {} },
    },
  });
  document.addEventListener('click', (event) => event.preventDefault());
  vi.useFakeTimers();
  startPaperContent();
  vi.runOnlyPendingTimers();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  return { messages };
}

it('when the paper side is off, list clicks do not fetch detail pages with cookies', async () => {
  const fetchMock = vi.fn(async () => ({ ok: true, text: async () => DCOLLECTION_DETAIL }));
  vi.stubGlobal('fetch', fetchMock);
  const page = startWithSettings(
    '<html><head><title>dCollection 검색</title></head><body><a id="pdf" href="/public_resource/pdf/200000611190_1.pdf">원문보기</a></body></html>',
    'https://scholar.dcollection.net/srch/srchList?query=off',
    { enabled: false },
  );
  document.querySelector('#pdf')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fetchMock.mock.calls.length, 0);
  assert.equal(page.messages.length, 0);
});

it('when the paper side is off, page contexts are not sent', () => {
  const page = startWithSettings(SCHOLARLY_PAGE, 'https://opaque.proxy.any-school.edu/article/off1', {
    enabled: false,
  });
  assert.equal(page.messages.length, 0);
});

// 3.10: 통합 설정(settings.enabled.paper)이 옛 키보다 우선한다.
it('when the unified settings turn the paper side off, page contexts are not sent', () => {
  const page = startWithSettings(
    SCHOLARLY_PAGE,
    'https://opaque.proxy.any-school.edu/article/off2',
    {},
    {
      paperRenameSettings: { enabled: true },
      settings: { enabled: { paper: false, report: true } },
    },
  );
  assert.equal(page.messages.length, 0);
});

it('when the paper side is on, the same page still sends its context', () => {
  const page = startWithSettings(SCHOLARLY_PAGE, 'https://opaque.proxy.any-school.edu/article/on1', {
    enabled: true,
  });
  assert.equal(page.messages.length, 1);
});
