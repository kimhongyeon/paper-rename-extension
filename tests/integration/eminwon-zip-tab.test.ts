// B5(PLAN.md 8절): onCreated·onChanged로 들어온 e-minwon ZIP에는 탭 ID가 없다. referrer로 탭을 찾아 순차 다운로드를 요청한다.
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

const EMINWON_PAGE = 'https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=1';
type Call = { tabId: unknown; payload: { type?: string } };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 헬퍼가 @ts-nocheck 파일이라 타입이 없다
let worker: any;
afterEach(() => worker?.dispose());

function setup() {
  const calls: Call[] = [];
  worker = createWorker({
    fastTimeouts: true,
    tabMessage(tabId: unknown, payload: { type?: string }) {
      calls.push({ tabId, payload });
      return { started: true };
    },
  });
  worker.message(
    { type: 'arch-report-page-ready', source: 'e-minwon', pageUrl: EMINWON_PAGE },
    { tab: { id: 22 }, frameId: 0, url: EMINWON_PAGE },
  );
  return calls;
}

const zip = {
  id: 5,
  url: 'https://www.e-minwon.go.kr/common/file/zipDownload.do?id=1',
  finalUrl: 'https://www.e-minwon.go.kr/common/file/zipDownload.do?id=1',
  referrer: EMINWON_PAGE,
  filename: '',
  mime: 'application/zip',
};

it('a ZIP seen by downloads.onCreated asks the e-minwon tab found by its referrer', async () => {
  const calls = setup();
  worker.chrome.downloads.onCreated.listeners.forEach((fn: (item: unknown) => void) => fn({ ...zip }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const queue = calls.filter((call) => /queue/i.test(String(call.payload.type)));
  expect(queue.map((call) => call.tabId)).toEqual([22]);
});

it('a ZIP seen by downloads.onChanged asks the same tab', async () => {
  const calls = setup();
  worker.chrome.downloads.search = (_query: unknown, cb: (items: unknown[]) => void) => cb([{ ...zip, id: 6 }]);
  worker.chrome.downloads.onChanged.listeners.forEach((fn: (delta: unknown) => void) =>
    fn({ id: 6, mime: { current: 'application/zip' } }),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  const queue = calls.filter((call) => /queue/i.test(String(call.payload.type)));
  expect(queue.map((call) => call.tabId)).toEqual([22]);
});
