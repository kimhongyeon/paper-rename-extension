// 콜백식 chrome 모의 워커(tests/helpers/worker.ts)를 쓴다.
// 2.10b(PLAN.md S8.4): tabs·webNavigation 권한 없이 탭 관계를 추적한다. 권한이 없으면 등록·허용 사이트가 아닌
// 페이지의 주소는 탭 정보(tab.url)와 onUpdated(changeInfo.url)에 나오지 않는다. 이 파일은 그 상태를 흉내 낸다:
// 주소가 보이지 않는 페이지는 onUpdated가 { status: 'complete' }만, 탭 정보는 { id }만 준다.
import assert from 'node:assert/strict';
import { afterEach, it } from 'vitest';
import { createWorker } from '../helpers/worker';

type Worker = ReturnType<typeof createWorker>;
type Tab = { id: number; openerTabId?: number; url?: string };
type Item = { id: number; url: string; referrer: string; filename: string; mime: string };
type Listener = (...args: unknown[]) => void;

const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});
function start(options: Record<string, unknown> = {}): Worker {
  const worker = createWorker({ fastTimeouts: true, ...options });
  workers.push(worker);
  return worker;
}

const RISS_PAGE = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A2';
const meta = {
  authors: ['이영희', '박민수'],
  year: '2023',
  titleMain: '고구려 산성의 축조 기법',
  journalName: '고구려발해연구',
  source: 'RISS',
};

function seedPaper(worker: Worker, tabId: number, pageUrl = RISS_PAGE) {
  worker.message(
    { type: 'paper-rename-download-context', context: { metadata: meta, pageUrl, capturedAt: Date.now() - 3000 } },
    { tab: { id: tabId }, frameId: 0 },
  );
}
const opened = (worker: Worker, tab: Tab) => worker.chrome.tabs.onCreated.listeners.forEach((fn: Listener) => fn(tab));
const updated = (
  worker: Worker,
  tabId: number,
  changeInfo: { status?: string; url?: string },
  tab: Tab = { id: tabId },
) => worker.chrome.tabs.onUpdated.listeners.forEach((fn: Listener) => fn(tabId, changeInfo, tab));
const sessionValue = (worker: Worker, key: string) => (worker.stores.session as Record<string, unknown>)[key];
const pageInfo = (worker: Worker) =>
  (worker.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }, undefined) ?? {}) as { success?: boolean };
const suggestedName = async (worker: Worker, item: Item) => {
  const results = (await worker.download(item)) as Array<{ filename?: string } | undefined>;
  return results.map((value) => value && value.filename).find(Boolean) || null;
};

it('a download in an unallowed viewer window opened by a paper tab gets the paper name', async () => {
  // RISS 탭(40)이 허용하지 않은 뷰어 창(41)을 열었다. 뷰어 탭의 주소는 보이지 않고, 사용자는 그 창을 보고 있다.
  const worker = start({ tabs: [{ id: 41, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  opened(worker, { id: 41, openerTabId: 40 });
  updated(worker, 41, { status: 'complete' });
  const name = await suggestedName(worker, {
    id: 1,
    url: 'https://viewer.unlisted.example/files/doc.pdf',
    referrer: 'https://viewer.unlisted.example/view?doc=A2',
    filename: 'doc.pdf',
    mime: 'application/pdf',
  });
  assert.ok(name && name.includes('고구려 산성의 축조 기법'), String(name));
});

it('a child tab that went straight to an unrelated page does not borrow the paper name', async () => {
  const worker = start({ tabs: [{ id: 41, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  opened(worker, { id: 41, openerTabId: 40 });
  updated(worker, 41, { status: 'complete' });
  const name = await suggestedName(worker, {
    id: 2,
    url: 'https://www.example-blog.com/manual.pdf',
    referrer: 'https://www.example-blog.com/post',
    filename: 'manual.pdf',
    mime: 'application/pdf',
  });
  assert.equal(name, null);
});

it('the focused tab is not taken as the download tab when its own address is visible', async () => {
  // 사용자가 보고 있는 탭(50)은 주소가 보이는 KCI 페이지다. 다운로드를 시작한 페이지(뷰어)는 그 탭이 아니다.
  const worker = start({ tabs: [{ id: 50, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  opened(worker, { id: 50, openerTabId: 40 });
  updated(worker, 50, { status: 'loading', url: 'https://www.kci.go.kr/kciportal/main.kci' });
  const name = await suggestedName(worker, {
    id: 3,
    url: 'https://viewer.unlisted.example/files/doc.pdf',
    referrer: 'https://viewer.unlisted.example/view?doc=A2',
    filename: 'doc.pdf',
    mime: 'application/pdf',
  });
  assert.equal(name, null);
});

it('without a referrer the focused hidden tab is not guessed as the download tab', async () => {
  const worker = start({ tabs: [{ id: 41, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  opened(worker, { id: 41, openerTabId: 40 });
  updated(worker, 41, { status: 'complete' });
  const name = await suggestedName(worker, {
    id: 5,
    url: 'https://viewer.unlisted.example/files/doc.pdf',
    referrer: '',
    filename: 'doc.pdf',
    mime: 'application/pdf',
  });
  assert.equal(name, null);
});

it('a paper tab that moved to an unallowed page does not name files from that page', async () => {
  const worker = start({ tabs: [{ id: 40, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  updated(worker, 40, { status: 'complete' });
  const name = await suggestedName(worker, {
    id: 4,
    url: 'https://files.unlisted.example/report.pdf',
    referrer: 'https://files.unlisted.example/list',
    filename: 'report.pdf',
    mime: 'application/pdf',
  });
  assert.equal(name, null);
});

it('the popup page cache is cleared when the tab lands on a page whose address is hidden', () => {
  const worker = start();
  seedPaper(worker, 22);
  assert.equal(pageInfo(worker).success, true);
  // 다운로드 링크를 누르는 순간의 loading으로는 지우지 않는다(0.2.0).
  updated(worker, 22, { status: 'loading' });
  assert.equal(pageInfo(worker).success, true);
  updated(worker, 22, { status: 'complete' });
  assert.equal(pageInfo(worker).success, false);
});

it('a page that finished loading with a visible address is not treated as hidden', () => {
  const worker = start();
  seedPaper(worker, 22);
  updated(worker, 22, { status: 'complete' }, { id: 22, url: RISS_PAGE });
  assert.equal(pageInfo(worker).success, true);
});

it('the report popup cache is cleared when the tab lands on a page whose address is hidden', () => {
  const worker = start({ data: { reportMetadata_22: { title: '경주 월성 발굴조사 보고서' } } });
  updated(worker, 22, { status: 'loading' });
  assert.ok(sessionValue(worker, 'reportMetadata_22'));
  updated(worker, 22, { status: 'complete' }, { id: 22, url: 'https://portal.nrich.go.kr/kor/view.do' });
  assert.ok(sessionValue(worker, 'reportMetadata_22'));
  updated(worker, 22, { status: 'complete' });
  assert.equal(sessionValue(worker, 'reportMetadata_22'), undefined);
});

const VIEWER_DOWNLOAD = {
  url: 'https://viewer.unlisted.example/files/doc.pdf',
  referrer: 'https://viewer.unlisted.example/view?doc=A2',
  filename: 'doc.pdf',
  mime: 'application/pdf',
};

it('a later hidden load in the viewer (the download click) does not count as a page that loaded much later', async () => {
  const worker = start({ tabs: [{ id: 41, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  opened(worker, { id: 41, openerTabId: 40 });
  updated(worker, 41, { status: 'complete' });
  // 20초 읽은 뒤 링크를 누르며 다시 complete가 왔다.
  worker.paper.recordHiddenTop(41, Date.now() + 20000);
  const name = await suggestedName(worker, { id: 6, ...VIEWER_DOWNLOAD });
  assert.ok(name && name.includes('고구려 산성의 축조 기법'), String(name));
});

it('a slow viewer whose first load finishes long after it opened still gets the paper name', async () => {
  const worker = start({ tabs: [{ id: 41, windowId: 1, active: true }] });
  seedPaper(worker, 40);
  opened(worker, { id: 41, openerTabId: 40 });
  worker.paper.recordHiddenTop(41, Date.now() + 20000);
  const name = await suggestedName(worker, { id: 7, ...VIEWER_DOWNLOAD });
  assert.ok(name && name.includes('고구려 산성의 축조 기법'), String(name));
});

// 워커 헬퍼는 fastTimeouts에서 전역 setTimeout을 30ms로 줄인다. 저장이 끝나기를 실제 시간으로 기다리려고 원래 타이머를 쓴다.
const realSetTimeout = globalThis.setTimeout;
const wait = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms));

it('the popup page cache stays cleared when the hidden load is what wakes the worker', async () => {
  const first = start();
  seedPaper(first, 22);
  const data = structuredClone(first.stores.session);
  const woken = start({ data, asyncStorage: true });
  updated(woken, 22, { status: 'complete' });
  await wait(80);
  const pages = (sessionValue(woken, 'paperRenamePageContexts') || []) as Array<{ tabId: number }>;
  assert.equal(pages.filter((entry) => entry.tabId === 22).length, 0);
});

it('report tab sources stay cleared when the hidden load is what wakes the worker', async () => {
  const data = {
    archReportDownloadState: {
      pendingContexts: [],
      tabSources: {
        '22': {
          source: 'nrich',
          pageUrl: 'https://portal.nrich.go.kr/kor/view.do',
          frames: {},
          capturedAt: Date.now(),
        },
      },
    },
  };
  const woken = start({ data, asyncStorage: true });
  updated(woken, 22, { status: 'complete' });
  await wait(80);
  const state = sessionValue(woken, 'archReportDownloadState') as { tabSources: Record<string, unknown> };
  assert.equal(state.tabSources['22'], undefined);
});

it('a one-shot page whose address is hidden still names downloads started from it', async () => {
  // 허용하지 않은 학술지 페이지가 다 뜬 뒤(주소 안 보임) 사용자가 툴바 아이콘으로 한 번 추출했다.
  const worker = start({ tabs: [{ id: 40, windowId: 1, active: true }] });
  updated(worker, 40, { status: 'complete' });
  worker.message(
    {
      type: 'paper-rename-download-context',
      context: {
        metadata: meta,
        scholarly: true,
        pageUrl: 'https://journal.unlisted.example/article/2',
        capturedAt: Date.now() + 5,
      },
    },
    { tab: { id: 40 }, frameId: 0 },
  );
  const name = await suggestedName(worker, {
    id: 8,
    url: 'https://journal.unlisted.example/article/2/pdf',
    referrer: 'https://journal.unlisted.example/article/2',
    filename: 'article.pdf',
    mime: 'application/pdf',
  });
  assert.ok(name && name.includes('고구려 산성의 축조 기법'), String(name));
});

it.each(['hidden', 'visible', 'reload'])(
  'discards one-shot downloads on %s navigation even after worker restart',
  async (mode) => {
    const pageUrl = 'https://journal.unlisted.example/article/2';
    const item = { id: 9, url: pageUrl + '/pdf', referrer: pageUrl, filename: 'article.pdf', mime: 'application/pdf' };
    const worker = start({ tabs: [{ id: 40, windowId: 1, active: true }] });
    worker.message(
      {
        type: 'paper-rename-download-context',
        context: { metadata: meta, scholarly: true, pageUrl, downloadUrl: item.url, capturedAt: Date.now() - 1000 },
      },
      { tab: { id: 40 }, frameId: 0 },
    );
    updated(worker, 40, { status: 'loading' });
    assert.ok(await suggestedName(worker, item));
    const woken = start({ data: structuredClone(worker.stores.session), asyncStorage: true });
    if (mode === 'visible') updated(woken, 40, { url: RISS_PAGE });
    else updated(woken, 40, { status: 'complete' }, mode === 'reload' ? { id: 40, url: pageUrl } : { id: 40 });
    await wait(80);
    assert.equal(await suggestedName(woken, item), null);
  },
);

it('does not reuse saved metadata after a site permission is revoked', async () => {
  const pageUrl = 'https://journal.unlisted.example/article/2';
  const url = pageUrl + '/pdf';
  const context = {
    metadata: meta,
    scholarly: true,
    pageUrl,
    downloadUrl: url,
    capturedAt: Date.now(),
    trust: 'allowed',
  };
  const worker = start({ data: { paperRenameRecentContexts: [{ tabId: 40, frameId: 0, context }] } });
  assert.equal(
    await suggestedName(worker, { id: 10, url, referrer: pageUrl, filename: 'article.pdf', mime: 'application/pdf' }),
    null,
  );
});

const origin = 'https://viewer.publisher.example';
const viewer = origin + '/view?doc=A2';
it.each([
  ['원문 뷰어', viewer, viewer, RISS_PAGE, true],
  ['일반 글', origin + '/post', origin + '/post', RISS_PAGE, false],
  ['다른 문서로 이동', viewer, origin + '/view?doc=A3', RISS_PAGE, false],
  ['부모가 다른 논문으로 이동한 뒤 연 뷰어', viewer, viewer, RISS_PAGE.replace('A2', 'A3'), false],
] as const)(
  '허용한 사이트의 새 탭에서 다운로드할 때 부모 논문 연결 여부를 확인한다 (%s)',
  async (_, first, referrer, parent, inherit) => {
    const worker = start({ data: { allowedSites: [{ origin, kind: 'site' }] } });
    seedPaper(worker, 40);
    updated(worker, 40, { url: parent });
    opened(worker, { id: 41, openerTabId: 40 });
    updated(worker, 41, { url: first });
    updated(worker, 41, { url: referrer });
    const name = await suggestedName(worker, {
      id: 1,
      url: origin + '/files/doc.pdf',
      referrer,
      filename: 'doc.pdf',
      mime: 'application/pdf',
    });
    if (inherit) assert.ok(name?.includes(meta.titleMain), String(name));
    else assert.equal(name, null);
  },
);
