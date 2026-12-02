// D14(2026-12-02 사용자 결정: 보고서 방식): 논문 쪽이 받은 보고서(citation_technical_report_* → documentType 'report')는
// 보고서 쪽의 활성 프리셋으로 이름을 짓는다. 논문 저장 폴더는 붙이지 않는다(보고서 쪽에는 폴더 설정이 없다).
// 다운로드는 논문 쪽이 맡으므로 켜짐 스위치는 논문 쪽(enabled.paper)을 따른다.
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';
import { DEFAULT_SETTINGS } from '../../src/core/config/settings';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

const PAGE = 'https://heripo.app/basecamp?reportId=4038a7c8-2073-4b8e-b268-54b27d141cfe';
const PDF =
  'https://heripo.app/api/basecamp/reports/4038a7c8-2073-4b8e-b268-54b27d141cfe/files/60855c27-80e4-48ef-bf53-c7c271d0eb53/download';
const settings = (patch: Record<string, unknown>) => ({ ...structuredClone(DEFAULT_SETTINGS), ...patch });

function worker(patch: Record<string, unknown> = {}): Worker {
  const w = createWorker({ data: { settings: settings(patch) } });
  workers.push(w);
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: {
          authors: ['(재)백제문화재단'],
          titleMain: '부여 화지산 백제과원 및 둘레길조성사업부지 내 유적',
          publisher: '(재)백제문화재단',
          year: '2025',
          language: 'ko',
          source: 'unknown',
          pageUrl: PAGE,
          documentType: 'report',
        },
        pageUrl: PAGE,
        downloadUrl: PDF,
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 31 }, frameId: 0 },
  );
  return w;
}

async function name(w: Worker): Promise<string | undefined> {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    url: PDF,
    finalUrl: PDF,
    filename: 'download.pdf',
    mime: 'application/pdf',
    referrer: PAGE,
    tabId: 31,
  })) as ({ filename: string } | undefined)[];
  return results[0]?.filename;
}

describe('헤리포 보고서 PDF의 이름(보고서 방식)', () => {
  it('기본 보고서 프리셋: 기관, 연도, 제목(기관이 두 번 나오지 않는다)', async () => {
    expect(await name(worker())).toBe('(재)백제문화재단, 2025, 부여 화지산 백제과원 및 둘레길조성사업부지 내 유적.pdf');
  });
  it('보고서 쪽의 활성 프리셋을 쓴다(기관별 정리)', async () => {
    const w = worker({ activePreset: { paper: 'builtin:default', report: 'builtin:report-archive' } });
    expect(await name(w)).toBe('(재)백제문화재단 2025 부여 화지산 백제과원 및 둘레길조성사업부지 내 유적.pdf');
  });
  it('논문 저장 폴더를 붙이지 않는다', async () => {
    const w = worker({ downloadFolder: '논문/{year}' });
    expect(await name(w)).toBe('(재)백제문화재단, 2025, 부여 화지산 백제과원 및 둘레길조성사업부지 내 유적.pdf');
  });
  it('논문 쪽이 꺼져 있으면 그대로 둔다', async () => {
    expect(await name(worker({ enabled: { paper: false, report: true } }))).toBeUndefined();
  });
});
