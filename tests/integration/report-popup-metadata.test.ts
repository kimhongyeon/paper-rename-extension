// B7(PLAN.md 8절): 팝업 인용문용 보고서 정보는 storage.session에 두고, 예전 버전이 local에 남긴 사본은 지운다.
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 헬퍼가 @ts-nocheck 파일이라 타입이 없다
let worker: any;
afterEach(() => worker?.dispose());

const PAGE = 'https://portal.nrich.go.kr/kor/originalUsrView.do?id=1';
const metadata = (url: string, reportTitle: string) => ({
  type: 'arch-report-metadata-extracted',
  metadata: { reportTitle, year: '2024', agency: '국립문화유산연구원', isTableExtract: true, url },
});

it('report metadata for the popup is kept in session storage, not on disk', () => {
  worker = createWorker();
  worker.message(metadata(PAGE, '경주 월성 발굴조사 보고서'), { tab: { id: 31 }, frameId: 0, url: PAGE });
  expect(worker.stores.session.reportMetadata_31?.reportTitle).toBe('경주 월성 발굴조사 보고서');
  expect(worker.stores.local.reportMetadata_31).toBeUndefined();
});

it('a table extract from another page in the same tab replaces the stored one', () => {
  worker = createWorker();
  worker.message(metadata(PAGE, '경주 월성 발굴조사 보고서'), { tab: { id: 31 }, frameId: 0, url: PAGE });
  const other = 'https://portal.nrich.go.kr/kor/originalUsrView.do?id=2';
  worker.message(metadata(other, '부여 관북리 유적'), { tab: { id: 31 }, frameId: 0, url: other });
  expect(worker.stores.session.reportMetadata_31?.reportTitle).toBe('부여 관북리 유적');
});

it('installing removes report metadata that older versions left on disk', () => {
  worker = createWorker();
  worker.stores.local.reportMetadata_7 = { reportTitle: '예전 보고서' };
  worker.stores.local.unrelated = 1;
  worker.chrome.runtime.onInstalled.listeners.forEach((fn: (details: unknown) => void) => fn({ reason: 'update' }));
  expect(worker.stores.local.reportMetadata_7).toBeUndefined();
  expect(worker.stores.local.unrelated).toBe(1);
});
