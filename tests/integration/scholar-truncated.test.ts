// 4.8(PLAN.md 10.4): 구글 스칼라가 줄여 보인 칸의 표시(truncatedFields)가 콘텐츠 → 백그라운드 → 팝업 탭 정보까지 남는다.
// 표시가 중간에 떨어지면 팝업의 "일부만"이 보이지 않는다. 다운로드 이름에는 잘린 표시가 들어가지 않는다.
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

const workers: ReturnType<typeof createWorker>[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

it('줄여 보인 칸의 표시가 팝업 탭 정보까지 남는다', () => {
  const w = createWorker();
  workers.push(w);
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
        downloadUrl: 'https://journal.example.org/files/1.pdf',
        originalFilename: '1.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
  const info = w.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }, undefined) as unknown as {
    success: boolean;
    original: Record<string, unknown>;
  };
  expect(info.success).toBe(true);
  expect(info.original.truncatedFields).toEqual(['authors', 'journalName']);
  expect(info.original.journalName).toBe('International journal of');
});
