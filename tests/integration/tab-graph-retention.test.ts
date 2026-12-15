// 콜백식 chrome 모의 워커(tests/helpers/worker.ts)를 쓴다.
// 2.12(PLAN.md S11): 브라우징 데이터를 필요한 만큼만, 브라우저를 닫으면 사라지는 곳에만 둔다.
import assert from 'node:assert/strict';
import { afterEach, it, vi } from 'vitest';
import { createWorker } from '../helpers/worker';

type Worker = ReturnType<typeof createWorker>;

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

it('without storage.session nothing about pages or tabs is written to disk (local)', () => {
  const worker = start({ noSession: true });
  seedPaper(worker, 40);
  worker.chrome.tabs.onUpdated.listeners.forEach((fn: (...args: unknown[]) => void) =>
    fn(40, { url: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A3' }, { id: 40 }),
  );
  const local = worker.stores.local as Record<string, unknown>;
  assert.equal(local.paperRenameRecentContexts, undefined);
  assert.equal(local.paperRenamePageContexts, undefined);
  assert.equal(local.paperRenameTabGraph, undefined);
});

it('installing removes copies that older versions left on disk', () => {
  const worker = start();
  // 시드 규칙상 이 키들은 session으로 가므로 local에 직접 넣는다.
  const local = worker.stores.local as Record<string, unknown>;
  local.paperRenameRecentContexts = [{ tabId: 1 }];
  local.paperRenamePageContexts = [{ tabId: 1 }];
  local.paperRenameTabGraph = { parents: {}, tops: { '1': { url: RISS_PAGE, at: 1 } } };
  worker.chrome.runtime.onInstalled.listeners.forEach((fn: (...args: unknown[]) => void) => fn({ reason: 'update' }));
  assert.equal(local.paperRenameRecentContexts, undefined);
  assert.equal(local.paperRenamePageContexts, undefined);
  assert.equal(local.paperRenameTabGraph, undefined);
});

type Listener = (...args: unknown[]) => void;
type Graph = { parents: Record<string, { parent: number }>; tops: Record<string, { url: string }> };
const opened = (worker: Worker, tab: { id: number; openerTabId?: number }) =>
  worker.chrome.tabs.onCreated.listeners.forEach((fn: Listener) => fn(tab));
const updated = (worker: Worker, tabId: number, changeInfo: { status?: string; url?: string }) =>
  worker.chrome.tabs.onUpdated.listeners.forEach((fn: Listener) => fn(tabId, changeInfo, { id: tabId }));
const storedGraph = (worker: Worker) =>
  (worker.stores.session as Record<string, unknown>).paperRenameTabGraph as Graph | undefined;
// 워커 헬퍼는 fastTimeouts에서 전역 setTimeout을 30ms로 줄인다. 저장이 끝나기를 실제 시간으로 기다리려고 원래 타이머를 쓴다.
const realSetTimeout = globalThis.setTimeout;
const wait = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms));

// Date.now를 앞으로 돌린다(타이머는 그대로 둔다).
function advanceClock(ms: number) {
  const realNow = Date.now.bind(Date);
  const offset = ms;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
}
afterEach(() => {
  vi.restoreAllMocks();
});

it('addresses of tabs unrelated to any paper are not kept past a short grace period', async () => {
  const worker = start();
  seedPaper(worker, 40);
  // 논문 정보가 없는 KCI 검색 탭(60). 주소는 보이지만 어느 논문 탭과도 관계없다.
  updated(worker, 60, { url: 'https://www.kci.go.kr/kciportal/po/search/poArtiSearList.kci' });
  updated(worker, 61, { status: 'complete' });
  await wait(60);
  advanceClock(3 * 60 * 1000);
  // 다음 저장(논문 탭의 이동) 때 관계없는 기록은 빠진다.
  updated(worker, 40, { url: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A3' });
  await wait(60);
  const graph = storedGraph(worker);
  assert.ok(graph);
  assert.equal(graph.tops['60'], undefined);
  assert.equal(graph.tops['61'], undefined);
  assert.ok(graph.tops['40'], 'the paper tab itself is still tracked');
});

it('a viewer tab opened before the paper info arrived keeps its lineage past the grace period', async () => {
  // 회귀 방지: 원문보기 창(41)이 열린 뒤에야 부모 탭(40)의 논문 정보가 왔다.
  const worker = start({ tabs: [{ id: 41, windowId: 1, active: true }] });
  opened(worker, { id: 41, openerTabId: 40 });
  updated(worker, 41, { status: 'complete' });
  seedPaper(worker, 40);
  await wait(60);
  advanceClock(3 * 60 * 1000);
  updated(worker, 40, { url: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A3' });
  await wait(60);
  const graph = storedGraph(worker);
  assert.ok(graph);
  assert.equal(graph.parents['41']?.parent, 40);
  assert.ok(graph.tops['41']);
  const results = (await worker.download({
    id: 1,
    url: 'https://viewer.unlisted.example/files/doc.pdf',
    referrer: 'https://viewer.unlisted.example/view?doc=A2',
    filename: 'doc.pdf',
    mime: 'application/pdf',
  })) as Array<{ filename?: string } | undefined>;
  const name = results.map((value) => value && value.filename).find(Boolean) || '';
  assert.ok(name.includes('고구려 산성의 축조 기법'), name);
});

it('a burst of address changes in a tab is written to storage once', async () => {
  const worker = start();
  seedPaper(worker, 40);
  // 첫 이동은 팝업용 페이지 정보를 비우므로 바로 쓴다(그때 탭 계보도 함께 쓰인다). 그 뒤의 연속 이동을 센다.
  updated(worker, 40, { url: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A2&page=1' });
  await wait(80);
  const before = worker.setCalls.length;
  // 뷰어가 쪽을 넘기며 주소를 연달아 바꾼다.
  for (let page = 2; page <= 5; page++) {
    updated(worker, 40, { url: `https://www.riss.kr/search/detail/DetailView.do?control_no=A2&page=${page}` });
  }
  opened(worker, { id: 41, openerTabId: 40 });
  await wait(80);
  const graphWrites = worker.setCalls.slice(before).filter((keys: string[]) => keys.includes('paperRenameTabGraph'));
  assert.equal(graphWrites.length, 1);
  const graph = storedGraph(worker);
  assert.ok(graph?.tops['40']?.url.endsWith('page=5'));
  assert.equal(graph?.parents['41']?.parent, 40);
});

it('a viewer opened minutes ago keeps its lineage when a tab event wakes the worker', async () => {
  // 원문보기 창(41)을 4분 전에 열었고, 그동안 서비스 워커는 잠들었다. 창 안에서 다운로드 링크를 누르자
  // 그 로딩(complete)이 워커를 깨웠고, 저장이 한 번 일어난 뒤 다운로드가 온다.
  const now = Date.now();
  const data = {
    paperRenameRecentContexts: [
      {
        tabId: 40,
        frameId: 0,
        context: {
          metadata: meta,
          scholarly: true,
          pageUrl: RISS_PAGE,
          downloadUrl: '',
          capturedAt: now - 5 * 60 * 1000,
        },
      },
    ],
    paperRenamePageContexts: [],
    paperRenameTabGraph: {
      parents: { '41': { parent: 40, at: now - 4 * 60 * 1000 } },
      tops: { '41': { url: '', hidden: true, at: now - 4 * 60 * 1000, firstSite: '', firstUrl: '' } },
    },
  };
  // 압축한 타이머는 부하에 따라 실제 비동기 저장소보다 다운로드 제한 시간이 먼저 끝날 수 있다.
  const worker = start({
    data,
    asyncStorage: true,
    fastTimeouts: false,
    tabs: [{ id: 41, windowId: 1, active: true }],
  });
  updated(worker, 41, { status: 'complete' });
  await vi.waitFor(
    () => {
      assert.ok(worker.setCalls.some((keys: string[]) => keys.includes('paperRenameTabGraph')));
    },
    { timeout: 2000, interval: 20 },
  );
  assert.equal(storedGraph(worker)?.parents['41']?.parent, 40);
  const results = (await worker.download({
    id: 9,
    url: 'https://viewer.unlisted.example/files/doc.pdf',
    referrer: 'https://viewer.unlisted.example/view?doc=A2',
    filename: 'doc.pdf',
    mime: 'application/pdf',
  })) as Array<{ filename?: string } | undefined>;
  const name = results.map((value) => value && value.filename).find(Boolean) || '';
  assert.ok(name.includes('고구려 산성의 축조 기법'), name);
});
