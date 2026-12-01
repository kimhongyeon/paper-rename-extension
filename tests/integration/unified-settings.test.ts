// 3.10(PLAN.md 9.4): 백그라운드는 통합 설정(settings)과 활성 프리셋으로 이름을 짓는다.
// 통합 설정이 없으면 옛 키를 마이그레이션과 같은 규칙으로 읽는다(옛 키 사례는 routing·off-state 테스트가 본다).
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';
import { DEFAULT_SETTINGS } from '../../src/core/config/settings';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
});
function worker(data: Record<string, unknown>): Worker {
  const w = createWorker({ data });
  workers.push(w);
  return w;
}

const settings = (patch: Record<string, unknown>) => ({ ...structuredClone(DEFAULT_SETTINGS), ...patch });

function seedPaper(w: Worker): void {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { titleMain: '논문 제목', authors: ['홍길동'], year: '2025', journalName: '학술지' },
        pageUrl: 'https://www.riss.kr/detail',
        downloadUrl: 'https://www.riss.kr/download.pdf',
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

function seedReport(w: Worker): void {
  w.message(
    {
      type: 'arch-report-download-context',
      context: {
        source: 'heritage',
        agency: '보고서기관',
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

async function download(w: Worker, url: string, tabId: number): Promise<string | undefined> {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    url,
    finalUrl: url,
    filename: 'download.pdf',
    mime: 'application/pdf',
    tabId,
  })) as ({ filename: string } | undefined)[];
  return results[0]?.filename;
}
const paperName = (w: Worker) => download(w, 'https://www.riss.kr/download.pdf', 22);
const reportName = (w: Worker) => download(w, 'https://www.heritage.go.kr/download.pdf', 11);

const userPreset = {
  id: 'user:11111111-2222-3333-4444-555555555555',
  name: '연도 먼저',
  locale: 'ko',
  byType: {
    default: [
      { kind: 'field', field: 'year' },
      { kind: 'text', text: ' - ' },
      { kind: 'field', field: 'title' },
    ],
  },
};

describe('통합 설정으로 이름 짓기', () => {
  it('통합 설정이 옛 키보다 우선한다(옛 키는 꺼짐, 통합 설정은 켜짐)', async () => {
    const w = worker({
      paperRenameSettings: { enabled: false },
      archReportSettings: { enabled: false },
      settings: settings({}),
    });
    seedPaper(w);
    seedReport(w);
    expect(await paperName(w)).toBe('홍길동, 2025, 「논문 제목」, 『학술지』.pdf');
    expect(await reportName(w)).toBe('보고서기관, 2026, 보고서 제목.pdf');
  });

  it('enabled.paper가 false면 논문 다운로드만 그대로 둔다', async () => {
    const w = worker({ settings: settings({ enabled: { paper: false, report: true } }) });
    seedPaper(w);
    seedReport(w);
    expect(await paperName(w)).toBeUndefined();
    expect(await reportName(w)).toBe('보고서기관, 2026, 보고서 제목.pdf');
  });

  it('enabled.report가 false면 보고서 다운로드만 그대로 둔다', async () => {
    const w = worker({ settings: settings({ enabled: { paper: true, report: false } }) });
    seedPaper(w);
    seedReport(w);
    expect(await reportName(w)).toBeUndefined();
    expect(await paperName(w)).toContain('논문 제목');
  });

  it('활성 내장 프리셋으로 짓는다', async () => {
    const w = worker({
      settings: settings({ activePreset: { paper: 'builtin:year-first', report: 'builtin:report-title' } }),
    });
    seedPaper(w);
    seedReport(w);
    expect(await paperName(w)).toMatch(/^2025/);
    expect(await reportName(w)).toBe('보고서 제목.pdf');
  });

  it('활성 사용자 프리셋은 preset:<uuid> 항목에서 읽는다', async () => {
    const w = worker({
      settings: settings({ activePreset: { paper: userPreset.id, report: DEFAULT_SETTINGS.activePreset.report } }),
      presetIndex: [userPreset.id],
      'preset:11111111-2222-3333-4444-555555555555': userPreset,
    });
    seedPaper(w);
    expect(await paperName(w)).toBe('2025 - 「논문 제목」.pdf');
  });

  it('활성 사용자 프리셋이 없어졌으면 기본 내장 프리셋을 쓴다', async () => {
    const w = worker({
      settings: settings({ activePreset: { paper: userPreset.id, report: DEFAULT_SETTINGS.activePreset.report } }),
    });
    seedPaper(w);
    expect(await paperName(w)).toBe('홍길동, 2025, 「논문 제목」, 『학술지』.pdf');
  });

  it('보고서 쪽에 논문 프리셋 ID가 있으면 보고서 기본 프리셋을 쓴다', async () => {
    const w = worker({ settings: settings({ activePreset: { paper: 'builtin:default', report: 'builtin:apa' } }) });
    seedReport(w);
    expect(await reportName(w)).toBe('보고서기관, 2026, 보고서 제목.pdf');
  });

  it('파일명 길이·폴더 설정을 쓴다', async () => {
    const w = worker({ settings: settings({ downloadFolder: '논문/{year}', maxFilenameLength: 40 }) });
    seedPaper(w);
    const name = (await paperName(w)) as string;
    expect(name.startsWith('논문/2025/')).toBe(true);
    expect(Array.from(name.slice('논문/2025/'.length)).length).toBeLessThanOrEqual(40);
  });

  it('3.11: 파일명 길이 설정은 보고서에도 쓴다(기본 180은 그대로)', async () => {
    const w = worker({ settings: settings({ maxFilenameLength: 40 }) });
    w.message(
      {
        type: 'arch-report-download-context',
        context: {
          source: 'heritage',
          agency: '보고서기관',
          year: '2026',
          reportTitle: '아주 긴 보고서 제목 '.repeat(8).trim(),
          pageUrl: 'https://www.heritage.go.kr/detail',
          downloadUrl: 'https://www.heritage.go.kr/download.pdf',
          originalFilename: 'download.pdf',
          capturedAt: Date.now(),
        },
      },
      { tab: { id: 11 }, frameId: 0 },
    );
    const name = (await reportName(w)) as string;
    expect(Array.from(name).length).toBeLessThanOrEqual(40);
    expect(name.endsWith('.pdf')).toBe(true);
  });

  it('3.10까지 저장된 통합 설정의 allowedSites 사본은 읽을 때 버린다', async () => {
    const w = worker({
      settings: {
        ...settings({ enabled: { paper: false, report: true } }),
        allowedSites: [{ origin: 'https://a.example', kind: 'site' }],
      },
    });
    seedPaper(w);
    expect(await paperName(w)).toBeUndefined(); // 설정은 그대로 읽힌다(꺼짐)
  });

  it('설정이 바뀌면 다시 읽어 툴바를 맞춘다', () => {
    const w = worker({ settings: settings({}) });
    expect(w.badges.at(-1)).toBe('');
    const next = settings({ enabled: { paper: false, report: false } });
    (w.stores.sync as Record<string, unknown>).settings = next;
    w.chrome.storage.onChanged.listeners.forEach((fn: (changes: unknown, area: string) => void) =>
      fn({ settings: { newValue: next } }, 'sync'),
    );
    expect(w.badges.at(-1)).toBe('OFF');
  });

  it('활성 사용자 프리셋 항목이 바뀌면 다음 다운로드에 반영된다', async () => {
    const key = 'preset:11111111-2222-3333-4444-555555555555';
    const w = worker({
      settings: settings({ activePreset: { paper: userPreset.id, report: DEFAULT_SETTINGS.activePreset.report } }),
      presetIndex: [userPreset.id],
      [key]: userPreset,
    });
    seedPaper(w);
    expect(await paperName(w)).toBe('2025 - 「논문 제목」.pdf');
    const edited = { ...userPreset, byType: { default: [{ kind: 'field', field: 'title' }] } };
    (w.stores.sync as Record<string, unknown>)[key] = edited;
    w.chrome.storage.onChanged.listeners.forEach((fn: (changes: unknown, area: string) => void) =>
      fn({ [key]: { newValue: edited } }, 'sync'),
    );
    expect(await paperName(w)).toBe('「논문 제목」.pdf');
  });
});
