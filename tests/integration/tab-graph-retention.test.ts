// 콜백식 chrome 모의 워커(tests/legacy/helpers/worker.ts)를 쓴다.
// 2.12(PLAN.md S11): 브라우징 데이터를 필요한 만큼만, 브라우저를 닫으면 사라지는 곳에만 둔다.
import assert from 'node:assert/strict';
import { afterEach, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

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
