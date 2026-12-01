// B10(PLAN.md 8절): 다운로드 컨트롤이 많은 탭이 다른 탭의 수집 정보를 밀어내지 않는다.
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 헬퍼가 @ts-nocheck 파일이라 타입이 없다
let worker: any;
afterEach(() => worker?.dispose());

const REPORT_PAGE = 'https://www.heritage.go.kr/heri/report/view.do?id=';

function reportContext(tabId: number, index: number) {
  const pageUrl = `${REPORT_PAGE}${tabId}`;
  worker.message(
    {
      type: 'arch-report-download-context',
      context: {
        source: 'heritage',
        pageUrl,
        reportTitle: `보고서 ${tabId}`,
        downloadUrl: `https://www.heritage.go.kr/upload/${tabId}/file${index}.pdf`,
        originalFilename: `file${index}.pdf`,
        capturedAt: Date.now(),
      },
    },
    { tab: { id: tabId }, frameId: 0, url: pageUrl },
  );
}

it('a report page with many download controls does not evict another tab', () => {
  worker = createWorker();
  reportContext(1, 0);
  for (let index = 0; index < 40; index++) reportContext(2, index);
  const tabs = worker.report._state.pendingContexts.map((entry: { tabId: number }) => entry.tabId);
  expect(tabs.filter((tabId: number) => tabId === 1)).toHaveLength(1);
  expect(tabs.filter((tabId: number) => tabId === 2)).toHaveLength(30);
});

const meta = { authors: ['홍길동'], year: '2024', titleMain: '논문', journalName: '학보', source: 'RISS' };

it('a paper tab sending many contexts does not evict another tab', () => {
  worker = createWorker();
  const send = (tabId: number, index: number) => {
    const pageUrl = `https://www.riss.kr/search/detail/DetailView.do?control_no=T${tabId}N${index}`;
    worker.message(
      { type: 'paper-rename-download-context', context: { metadata: meta, pageUrl, capturedAt: Date.now() } },
      { tab: { id: tabId }, frameId: 0, url: pageUrl },
    );
  };
  send(1, 0);
  for (let index = 0; index < 40; index++) send(2, index);
  const tabs = worker.paper._state.pendingContexts.map((entry: { tabId: number }) => entry.tabId);
  expect(tabs.filter((tabId: number) => tabId === 1)).toHaveLength(1);
  expect(tabs.filter((tabId: number) => tabId === 2)).toHaveLength(30);
});
