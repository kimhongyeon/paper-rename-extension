// 콜백식 chrome 모의 워커(tests/legacy/helpers/worker.ts)를 쓴다.
// 2.15(PLAN.md S15): 꺼져 있으면 다운로드 결정이 설정 한 번만 읽고 답한다. 저장된 정보(session)를 기다리지 않는다.
import assert from 'node:assert/strict';
import { afterEach, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});

const OFF = {
  paperRenameSettings: { enabled: false },
  archReportSettings: { enabled: false },
};

// 워커가 막 깨어났고 session 읽기가 응답하지 않는 상황(설정은 sync에서 비동기로 온다).
function wokenOffWorker(): Worker {
  const worker = createWorker({ data: OFF, asyncStorage: true, hangSession: true });
  workers.push(worker);
  return worker;
}

async function timedDownload(worker: Worker, item: Record<string, unknown>) {
  const started = Date.now();
  const results = (await worker.download(item)) as Array<{ filename?: string } | undefined>;
  return { elapsed: Date.now() - started, names: results.map((value) => value && value.filename).filter(Boolean) };
}

it('a paper download is answered without waiting for stored contexts when the paper side is off', async () => {
  const { elapsed, names } = await timedDownload(wokenOffWorker(), {
    id: 1,
    url: 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=X',
    referrer: 'https://www.riss.kr/search/detail/DetailView.do?control_no=X',
    filename: 'FullText.pdf',
    mime: 'application/pdf',
  });
  assert.deepEqual(names, []);
  assert.ok(elapsed < 500, `took ${elapsed}ms`);
});

it('a report download is answered without waiting for stored report state when the report side is off', async () => {
  const { elapsed, names } = await timedDownload(wokenOffWorker(), {
    id: 2,
    url: 'https://www.heritage.go.kr/download/report.pdf',
    referrer: 'https://www.heritage.go.kr/heri/report/view.do',
    filename: 'report.pdf',
    mime: 'application/pdf',
  });
  assert.deepEqual(names, []);
  assert.ok(elapsed < 500, `took ${elapsed}ms`);
});
