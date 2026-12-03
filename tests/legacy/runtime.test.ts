// 1단계 이식 테스트. 원본: legacy-paper/tests/runtime.test.cjs(워커만 쓰는 것),
// legacy-archreport/tests/runtime.test.cjs(전부), 그리고 두 run-tests.js에서 워커 모의 환경을 쓰던 1개씩.
// 원본은 두 확장을 각각의 워커로 띄웠다. 이제는 한 워커 안에서 두 쪽이 함께 돈다.
// 원본 단언 중 공존 프로토콜 메시지(worker.external)를 보던 것은 통합 후 메시지가 없어 항상 참이다. 그대로 두었다.
import assert from 'node:assert/strict';
import { afterEach, it as test } from 'vitest';
import * as policy from '../../src/core/sites/site-policy';
import { detectSource } from '../../src/core/sites/paper-source';
import { createWorker as createLegacyWorker, type Worker, type WorkerOptions } from '../helpers/worker';

const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});
// 원본 시그니처 createWorker(root, options)를 유지한다(root는 쓰지 않는다).
function createWorker(_root: string, options?: WorkerOptions) {
  const worker = createLegacyWorker(options);
  workers.push(worker);
  return worker;
}
const root = '.';
const t = { after(_fn: () => void) {} };

// ── 논문(원본 legacy-paper/tests/runtime.test.cjs) ──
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

// 2.1(PLAN.md S1): 사이트별 파서 힌트(detectSource)는 원본처럼 느슨하게 알아보고, 학술 사이트 판정은
// 프록시를 허용했을 때만 참이다. 원본 단언은 "허용한 경우"로 옮기고 "허용하지 않은 경우"를 더했다.
test('normalization is shared across source-specific parsers and site classification', () => {
  const proxied = [
    'https://www-kci-go-kr-ssl.proxy.any.edu/kciportal/ci/article?artiId=1',
    'https://gateway.other.edu/route?url=https%3A%2F%2Fwww.kci.go.kr%2Fkciportal%2Fci%2Farticle%3FartiId%3D1',
  ];
  const blob = 'blob:https://www-riss-kr-ssl.any-school.edu/id';
  for (const url of proxied) {
    assert.equal(detectSource(url), 'KCI');
    assert.equal(policy.isAcademicSite(url), false, `허용 전: ${url}`);
    assert.equal(policy.looksLikeAcademicSite(url), true);
  }
  assert.equal(detectSource('https://krm-or-kr.proxy.any.edu/article'), 'KRM');
  assert.equal(policy.isAcademicSite(blob), false);
  policy.setAllowedSites([
    { origin: 'https://*.proxy.any.edu', kind: 'proxy' },
    { origin: 'https://gateway.other.edu', kind: 'proxy' },
    { origin: 'https://*.any-school.edu', kind: 'proxy' },
  ]);
  try {
    for (const url of proxied) assert.equal(policy.isAcademicSite(url), true, `허용 후: ${url}`);
    assert.equal(policy.isAcademicSite(blob), true);
  } finally {
    policy.setAllowedSites([]);
  }
  assert.equal(policy.isAcademicSite('https://example.org/search?q=https://www.riss.kr/'), false);
  assert.equal(policy.isAcademicSite('https://example.org/download/scienceon-report.pdf'), false);
});
test('metadata-less academic download yields without requesting a report filename', async () => {
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  const results = await worker.download({ id: 2, url: 'https://www.riss.kr/download.pdf', filename: 'download.pdf' });
  assert.ok(results.every((value) => !value));
  assert.ok(worker.external.every(([id, message]) => /^[a-p]{32}$/.test(id) && message.type === 'decide'));
});
// 2.3(PLAN.md S2): 등록되지 않은 페이지는 다른 사이트(CDN)의 주소를 downloadUrl로 밝힐 수 없다(저장 시 비운다).
// 원본은 주소 일치만으로 이름을 바꿨다. 이제는 그 페이지에서 시작된 다운로드(referrer)일 때만 바꾼다.
test('unknown CDN downloads require an exact URL or page referrer, never just an active tab', async () => {
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  seed(worker, {
    scholarly: true,
    pageUrl: 'https://opaque.any.edu/article/123',
    downloadUrl: 'https://cdn.example.org/signed/123',
  });
  assert.ok(
    (
      await worker.download({ id: 3, url: 'https://unrelated.example.org/download.pdf', filename: 'download.pdf' })
    ).every((value) => !value),
  );
  // 주소만 같고 그 페이지에서 시작됐다는 근거가 없으면 바꾸지 않는다(다른 사이트가 남의 파일 주소를 등록하는 공격).
  assert.ok(
    (await worker.download({ id: 4, url: 'https://cdn.example.org/signed/123', filename: 'download.pdf' })).every(
      (value) => !value,
    ),
  );
  // 그 논문 페이지에서 누른 다운로드(referrer)는 바꾼다.
  const [result] = await worker.download({
    id: 5,
    url: 'https://cdn.example.org/signed/123',
    referrer: 'https://opaque.any.edu/article/123',
    filename: 'download.pdf',
  });
  assert.ok(result && result.filename.includes(meta.titleMain), JSON.stringify(result));
});
test('school-proxied report downloads remain archreport responsibility', async () => {
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  seed(worker, {
    scholarly: true,
    pageUrl: 'https://paper.proxy.any.edu/article/123',
    downloadUrl: 'https://www-heritage-go-kr.proxy.any.edu/download.pdf',
  });
  assert.ok(
    (
      await worker.download({
        id: 5,
        url: 'https://www-heritage-go-kr.proxy.any.edu/download.pdf',
        filename: 'download.pdf',
      })
    ).every((value) => !value),
  );
});
test('OFF is honored on worker startup and retained contexts do not rename', async () => {
  const worker = createWorker(root, { data: { paperRenameSettings: { enabled: false } } });
  t.after(() => worker.dispose());
  seed(worker, { pageUrl: 'https://www.riss.kr/detail', downloadUrl: 'https://www.riss.kr/download.pdf' });
  assert.ok(
    (await worker.download({ id: 6, url: 'https://www.riss.kr/download.pdf', filename: 'download.pdf' })).every(
      (value) => !value,
    ),
  );
});
test('unresponsive storage does not leave the download indefinitely pending', async () => {
  const worker = createWorker(root, { hangStorage: true, fastTimeouts: true });
  t.after(() => worker.dispose());
  assert.ok(
    (await worker.download({ id: 7, url: 'https://www.riss.kr/download.pdf', filename: 'download.pdf' })).every(
      (value) => !value,
    ),
  );
});
test('iframe popup metadata survives download consumption and worker restart, but not navigation', async () => {
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  const url = 'https://opaque.any-school.edu/pdf/123';
  seed(worker, { scholarly: true, pageUrl: 'https://opaque.any-school.edu/article/123', downloadUrl: url }, 4);
  assert.ok((await worker.download({ id: 8, url, filename: 'download.pdf' }))[0]);
  const restarted = createWorker(root, { data: worker.data });
  t.after(() => restarted.dispose());
  assert.equal(
    restarted.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }).metadata.titleMain,
    meta.titleMain,
  );
  restarted.chrome.tabs.onUpdated.listeners.forEach((fn) =>
    fn(22, { status: 'loading', url: 'https://opaque.any-school.edu/other' }, { id: 22 }),
  );
  assert.equal(restarted.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }).success, false);
});
test('async storage hydration does not clobber existing tab contexts and lineage on worker wake-up', async () => {
  const initialData = {
    paperRenameRecentContexts: [
      {
        tabId: 10,
        frameId: 0,
        context: {
          scholarly: true,
          metadata: { authors: ['김기존'], year: '2024', titleMain: '기존 탭의 논문', source: 'RISS' },
          pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=OLD1',
          downloadUrl: '',
          capturedAt: Date.now() - 5000,
        },
      },
    ],
    paperRenamePageContexts: [],
    paperRenameTabGraph: { parents: { '11': { parent: 10, at: Date.now() - 4000 } }, tops: {}, navigations: [] },
  };
  const worker = createWorker(root, { data: initialData, asyncStorage: true });
  t.after(() => worker.dispose());
  seed(
    worker,
    {
      scholarly: true,
      pageUrl: 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=NEW2',
      downloadUrl: '',
    },
    0,
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(worker.data.paperRenameRecentContexts.length, 2, '기존 탭과 새 탭 컨텍스트가 모두 보존되어야 한다');
  assert.equal(worker.data.paperRenameTabGraph.parents['11'].parent, 10, '기존 탭 계보가 덮어써지지 않아야 한다');
});

// 원본 legacy-paper/tests/run-tests.js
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
test("context survives the tab's own loading event caused by the download click", async () => {
  const worker = createWorker(root, { id: 'abcdefghijklmnopabcdefghijklmnop' });
  worker.message(
    {
      type: 'paper-rename-download-context',
      context: {
        metadata: fullMeta,
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=abc',
        downloadUrl: '',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
  worker.chrome.tabs.onUpdated.listeners.forEach((fn) => fn(22, { status: 'loading' }, { id: 22 }));
  const [result] = await worker.download({
    id: 9,
    tabId: 22,
    url: 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=abc',
    filename: 'FullText.pdf',
  });
  assert.ok(result && result.filename.includes(fullMeta.titleMain), JSON.stringify(result));
});

// ── 보고서(원본 legacy-archreport/tests/runtime.test.cjs) ──
function report(worker: Worker) {
  worker.message(
    {
      type: 'arch-report-download-context',
      context: {
        source: 'heritage',
        agency: '기관',
        year: '2026',
        reportTitle: '보고서 제목',
        pageUrl: 'https://www.heritage.go.kr/detail',
        downloadUrl: 'https://www.heritage.go.kr/download.pdf',
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 11 }, frameId: 0 },
  );
}
for (const url of [
  'https://history.seoul.go.kr/files/download.pdf',
  'blob:https://www.riss.kr/a-guid',
  'blob:https://www-riss-kr-ssl.proxy.any-school.edu/a-guid',
  'https://library.any-school.edu/route?url=https%3A%2F%2Fwww.kci.go.kr%2Fkciportal%2Farticle',
  'https://unknown-journal.proxy.other-school.edu/download.pdf',
  'https://example.org/download.pdf',
])
  test(`does not rename another site's download: ${url}`, async () => {
    const worker = createWorker(root);
    t.after(() => worker.dispose());
    report(worker);
    const results = await worker.download({
      id: 1,
      url,
      finalUrl: url,
      filename: 'download.pdf',
      mime: 'application/pdf',
    });
    assert.ok(results.every((value) => !value));
    assert.ok(
      worker.external.every(
        ([id, message]) => /^[a-p]{32}$/.test(id) && message.protocol === 'kr-download-filename-coop',
      ),
    );
  });
test('report download still renames and duplicate suffix is not blamed on an extension', async () => {
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  report(worker);
  const url = 'https://www.heritage.go.kr/download.pdf';
  const [result] = await worker.download({ id: 2, url, finalUrl: url, filename: 'download.pdf' });
  assert.equal(result.filename, '기관, 2026, 보고서 제목.pdf');
  worker.chrome.downloads.onChanged.listeners.forEach((fn) =>
    fn({ id: 2, filename: { current: 'C:\\Downloads\\기관, 2026, 보고서 제목 (1).pdf' } }),
  );
  assert.equal(worker.warnings.length, 0);
  assert.ok(!worker.badges.includes('!'));
});
test('disabled worker never renames on its own', async () => {
  const worker = createWorker(root, { data: { archReportSettings: { enabled: false } } });
  t.after(() => worker.dispose());
  report(worker);
  const url = 'https://www.heritage.go.kr/download.pdf';
  assert.ok((await worker.download({ id: 3, url, finalUrl: url, filename: 'download.pdf' })).every((value) => !value));
});
test('report context survives a service worker restart', async () => {
  const worker = createWorker(root);
  t.after(() => worker.dispose());
  report(worker);
  const restarted = createWorker(root, { data: worker.data });
  t.after(() => restarted.dispose());
  const url = 'https://www.heritage.go.kr/download.pdf';
  const [result] = await restarted.download({ id: 4, url, finalUrl: url, filename: 'download.pdf' });
  assert.equal(result && result.filename, '기관, 2026, 보고서 제목.pdf');
});
// 2.1(PLAN.md S1): blob은 만든 쪽 출처라 그대로 인정하고, 프록시·감싼 주소는 허용했을 때만 보고서 사이트다.
// 손을 떼는 판단용 느슨한 판정은 원본처럼 알아본다.
test('report scope follows blob, wrapped URLs and university proxies', () => {
  const blob = 'blob:https://www.e-minwon.go.kr/id';
  const proxied = [
    'https://e-minwon-go-kr-ssl.proxy.any.edu/file',
    'https://proxy.other.edu/route?url=https%3A%2F%2Fportal.nrich.go.kr%2Ffile',
  ];
  assert.equal(policy.isReportSite(blob), true);
  assert.equal(policy.isAcademicSite(blob), false);
  for (const url of proxied) {
    assert.equal(policy.isReportSite(url), false, `허용 전: ${url}`);
    assert.equal(policy.looksLikeReportSite(url), true, url);
    assert.equal(policy.isAcademicSite(url), false, url);
  }
  policy.setAllowedSites([
    { origin: 'https://*.proxy.any.edu', kind: 'proxy' },
    { origin: 'https://proxy.other.edu', kind: 'proxy' },
  ]);
  try {
    for (const url of proxied) {
      assert.equal(policy.isReportSite(url), true, `허용 후: ${url}`);
      assert.equal(policy.isAcademicSite(url), false, url);
    }
  } finally {
    policy.setAllowedSites([]);
  }
});
test('async storage hydration does not clobber existing report contexts and tabSources on worker wake-up', async () => {
  const initialData = {
    archReportDownloadState: {
      pendingContexts: [
        {
          tabId: 10,
          frameId: 0,
          context: {
            source: 'heritage',
            agency: '기존기관',
            year: '2024',
            reportTitle: '기존 보고서',
            pageUrl: 'https://www.heritage.go.kr/old',
            downloadUrl: 'https://www.heritage.go.kr/old.pdf',
            originalFilename: 'old.pdf',
            capturedAt: Date.now() - 5000,
          },
        },
      ],
      tabSources: {
        '10': {
          source: 'heritage',
          pageUrl: 'https://www.heritage.go.kr/old',
          frames: {},
          capturedAt: Date.now() - 5000,
        },
      },
    },
  };
  const worker = createWorker(root, { data: initialData, asyncStorage: true });
  t.after(() => worker.dispose());
  worker.message(
    {
      type: 'arch-report-download-context',
      context: {
        source: 'nrich',
        agency: '신규기관',
        year: '2026',
        reportTitle: '신규 보고서',
        pageUrl: 'https://portal.nrich.go.kr/new',
        downloadUrl: 'https://portal.nrich.go.kr/new.pdf',
        originalFilename: 'new.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(
    worker.data.archReportDownloadState.pendingContexts.length,
    2,
    '기존 탭과 새 탭 보고서 컨텍스트가 모두 보존되어야 한다',
  );
  assert.ok(worker.data.archReportDownloadState.tabSources['10'], '기존 탭 출처가 덮어써지지 않아야 한다');
  assert.ok(worker.data.archReportDownloadState.tabSources['22'], '새 탭 출처도 저장되어야 한다');
});

// 원본 legacy-archreport/tests/run-tests.js
test('background deduplicates empty-URL contexts while keeping distinct e-minwon queue items', () => {
  const worker = createWorker(root, { id: 'ponmlkjihgfedcbaponmlkjihgfedcba' });
  const baseCtx = {
    source: 'cihc',
    reportTitle: '조선왕실 가봉태실 근현대 학술자료집',
    agency: '충남역사문화연구원',
    year: '2025',
    pageUrl: 'https://www.cihc.or.kr/kor/22/archive/01',
    downloadUrl: '',
    originalFilename: '',
  };
  for (let i = 0; i < 6; i += 1) {
    worker.message(
      { type: 'arch-report-download-context', context: Object.assign({}, baseCtx, { capturedAt: Date.now() + i }) },
      { tab: { id: 10 }, frameId: 0 },
    );
  }
  assert.equal(worker.data.archReportDownloadState.pendingContexts.length, 1);
  const queueBase = {
    source: 'e-minwon',
    reportTitle: '다중 보고서',
    originalFilename: 'report.pdf',
    pageUrl: 'https://www.e-minwon.go.kr/detail',
    queueBatchId: 'batch-99',
  };
  worker.message(
    {
      type: 'arch-report-download-context',
      context: Object.assign({}, queueBase, { queueOrder: '1', sequenceNumber: '1' }),
    },
    { tab: { id: 12 }, frameId: 0 },
  );
  worker.message(
    {
      type: 'arch-report-download-context',
      context: Object.assign({}, queueBase, { queueOrder: '2', sequenceNumber: '2' }),
    },
    { tab: { id: 12 }, frameId: 0 },
  );
  assert.equal(worker.data.archReportDownloadState.pendingContexts.length, 3);
});
