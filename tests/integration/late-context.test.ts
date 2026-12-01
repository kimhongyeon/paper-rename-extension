// B14(PLAN.md 8절): 페이지가 뜬 직후의 다운로드는 콘텐츠 스크립트의 정보보다 다운로드 결정이 먼저 올 수 있다.
// 학술 사이트의 문서 다운로드인데 맞는 정보가 아직 없으면 결정 예산 안에서 한 번 짧게 기다린다.
import assert from 'node:assert/strict';
import { afterEach, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});

const PAGE =
  'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART0001';
const meta = {
  authors: ['김철수'],
  year: '2024',
  titleMain: '백제 한성기 토기의 편년',
  journalName: '백제학보',
  source: 'KCI',
};
const realSetTimeout = globalThis.setTimeout;

it('a context that arrives shortly after the download decision starts still names the file', async () => {
  const worker = createWorker({ tabs: [{ id: 22, windowId: 1, active: true }] });
  workers.push(worker);
  const pending = worker.download({
    id: 1,
    tabId: 22,
    url: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteServDownload.kci?artiId=ART0001',
    referrer: PAGE,
    filename: 'ART0001.pdf',
    mime: 'application/pdf',
  }) as Promise<Array<{ filename?: string } | undefined>>;
  realSetTimeout(() => {
    worker.message(
      {
        type: 'paper-rename-download-context',
        context: { metadata: meta, pageUrl: PAGE, scholarly: true, capturedAt: Date.now() },
      },
      { tab: { id: 22 }, frameId: 0 },
    );
  }, 200);
  const name = (await pending).map((value) => value && value.filename).find(Boolean) || '';
  assert.ok(name.includes('백제 한성기 토기의 편년'), name);
});

it('a download on an academic site with no context at all is not held past the short wait', async () => {
  const worker = createWorker({ tabs: [{ id: 22, windowId: 1, active: true }] });
  workers.push(worker);
  const started = Date.now();
  const results = (await worker.download({
    id: 2,
    tabId: 22,
    url: 'https://www.kci.go.kr/kciportal/files/notice.pdf',
    referrer: 'https://www.kci.go.kr/kciportal/main.kci',
    filename: 'notice.pdf',
    mime: 'application/pdf',
  })) as Array<{ filename?: string } | undefined>;
  assert.deepEqual(results.map((value) => value && value.filename).filter(Boolean), []);
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started}ms`);
});
