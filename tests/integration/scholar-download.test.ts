// 4.8(PLAN.md 10.4): 구글 스칼라 결과의 [PDF] 링크로 받은 파일.
// - 줄여 보인 칸의 표시(truncatedFields)가 콘텐츠 → 백그라운드 → 팝업 탭 정보까지 남는다(떨어지면 팝업의 "일부만"이 안 보인다).
// - [PDF] 링크는 외부 호스트로 바로 간다(V29). S2: 클릭한 주소와 정확히 같은 다운로드만 그 행의 서지로 이름을 바꾼다.
//   출판사가 다른 주소로 넘겨도(finalUrl) 처음 주소(url)가 같으면 같다. 다른 탭의 관계없는 외부 다운로드는 건드리지 않는다.
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

const workers: ReturnType<typeof createWorker>[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

const PDF_URL = 'https://journal.example.org/files/1.pdf';

function captureRow(w: ReturnType<typeof createWorker>) {
  const metadata = {
    authors: ['AW Senna', 'R Evers', 'J Jumpe', 'J Kirkman', 'L Sifra'],
    titleMain: 'Improved protein structure prediction using potentials from deep learning',
    journalName: 'International journal of',
    year: '2020',
    source: 'unknown',
    language: 'und',
    pageUrl: 'https://scholar.google.com/scholar?q=x',
    truncatedFields: ['authors', 'journalName'],
  };
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata,
        pageUrl: 'https://scholar.google.com/scholar?q=x',
        downloadUrl: PDF_URL,
        originalFilename: '1.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

function worker() {
  const w = createWorker();
  workers.push(w);
  return w;
}

async function download(w: ReturnType<typeof createWorker>, item: Record<string, unknown>) {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    filename: '1.pdf',
    mime: 'application/pdf',
    ...item,
  })) as ({ filename: string } | undefined)[];
  return results[0]?.filename;
}

it('줄여 보인 칸의 표시가 팝업 탭 정보까지 남는다', () => {
  const w = worker();
  captureRow(w);
  const info = w.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }, undefined) as unknown as {
    success: boolean;
    original: Record<string, unknown>;
  };
  expect(info.success).toBe(true);
  expect(info.original.truncatedFields).toEqual(['authors', 'journalName']);
  expect(info.original.journalName).toBe('International journal of');
});

it('[PDF] 링크의 다운로드는 출판사가 다른 주소로 넘겨도 그 행의 서지로, 잘린 표시 없이 이름을 바꾼다', async () => {
  const w = worker();
  captureRow(w);
  const name = await download(w, {
    url: PDF_URL,
    finalUrl: 'https://cdn.journal-files.example.net/a/1.pdf?token=x',
    referrer: 'https://scholar.google.com/',
    tabId: 22,
  });
  expect(name).toContain('Improved protein structure prediction using potentials from deep learning');
  expect(name).toContain('International journal of');
  expect(name).not.toMatch(/…|\.\.\./);
});

it('다른 탭의 관계없는 외부 다운로드는 스칼라 행의 서지를 쓰지 않는다', async () => {
  const w = worker();
  captureRow(w);
  const name = await download(w, {
    url: 'https://other.example.com/report.pdf',
    finalUrl: 'https://other.example.com/report.pdf',
    referrer: 'https://other.example.com/',
    tabId: 23,
  });
  expect(name ?? '').not.toContain('Improved protein structure prediction');
});

describe('같은 탭에서 PDF가 열린 뒤(뷰어 경로)', () => {
  function navigate(w: ReturnType<typeof createWorker>, url: string) {
    w.chrome.tabs.onUpdated.listeners.forEach((fn: (...args: unknown[]) => void) => fn(22, { url }, { id: 22, url }));
  }

  it.each([
    ['PDF 주소', PDF_URL],
    ['빈 referrer', ''],
  ])('뷰어에서 받은 파일도 그 행의 서지로 이름을 바꾼다(referrer: %s)', async (_label, referrer) => {
    const w = worker();
    captureRow(w);
    navigate(w, PDF_URL);
    const name = await download(w, { url: PDF_URL, finalUrl: PDF_URL, referrer, tabId: 22 });
    expect(name).toContain('Improved protein structure prediction using potentials from deep learning');
  });

  it('팝업의 "지금 페이지 정보"는 탭이 옮겨 가면 비운다(뷰어 탭의 팝업에는 행의 서지·"일부만"이 나오지 않는다)', () => {
    const w = worker();
    captureRow(w);
    navigate(w, PDF_URL);
    const info = w.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }, undefined) as unknown as {
      success: boolean;
    };
    expect(info.success).toBe(false);
  });
});
