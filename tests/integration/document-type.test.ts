// 2.9(PLAN.md S7): 실제 라우팅에서 문서가 아닌 다운로드는 이름을 바꾸지 않는다.
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

type Worker = ReturnType<typeof createWorker>;
let w: Worker | undefined;
afterEach(() => w?.dispose());

const PAPER_PAGE = 'https://www.kci.go.kr/kciportal/ci/sereArti/ciSereArtiView.kci?id=1';
const REPORT_PAGE = 'https://www.heritage.go.kr/heri/cul/culSelectDetail.do';

function seedPaper(worker: Worker, downloadUrl: string, originalFilename = 'download.pdf') {
  worker.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { titleMain: '논문 제목', authors: ['논문저자'], year: '2025' },
        pageUrl: PAPER_PAGE,
        downloadUrl,
        originalFilename,
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

function seedReport(worker: Worker, downloadUrl: string) {
  worker.message(
    {
      type: 'arch-report-download-context',
      context: {
        source: 'heritage',
        agency: '보고서기관',
        year: '2026',
        reportTitle: '보고서 제목',
        pageUrl: REPORT_PAGE,
        downloadUrl,
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 11 }, frameId: 0 },
  );
}

async function download(worker: Worker, item: Record<string, unknown>, tabId: number) {
  const results = (await worker.download({ id: Math.floor(Math.random() * 1e9), tabId, ...item })) as (
    { filename: string } | undefined
  )[];
  return results[0]?.filename;
}

describe('논문 쪽', () => {
  it.each([
    ['citation.ris', 'application/x-research-info-systems'],
    ['export.csv', 'text/csv'],
    ['figure.png', 'image/png'],
  ])('등록 사이트에서 받은 %s는 그대로 둔다', async (filename, mime) => {
    w = createWorker();
    const url = `https://www.kci.go.kr/kciportal/download/${filename}`;
    seedPaper(w, url);
    expect(await download(w, { url, finalUrl: url, filename, mime, referrer: PAPER_PAGE }, 22)).toBeUndefined();
  });

  it('등록 사이트의 형식 모를 다운로드는 .pdf로 바꾼다(기존 동작)', async () => {
    w = createWorker();
    const url = 'https://www.kci.go.kr/kciportal/po/download/FullText';
    seedPaper(w, url);
    const name = await download(
      w,
      { url, finalUrl: url, filename: 'FullText', mime: 'application/octet-stream', referrer: PAPER_PAGE },
      22,
    );
    expect(name).toMatch(/논문 제목.*\.pdf$/);
  });

  it('등록되지 않은 호스트의 형식 모를 다운로드는 컨텍스트가 있어도 그대로 둔다', async () => {
    w = createWorker();
    const url = 'https://cdn.example.net/files/FullText';
    seedPaper(w, url);
    expect(
      await download(w, { url, finalUrl: url, filename: 'FullText', mime: 'application/octet-stream' }, 22),
    ).toBeUndefined();
  });

  it('페이지가 originalFilename으로 .hwp라고 해도 형식을 모르면 .pdf다(페이지가 준 확장자를 쓰지 않는다)', async () => {
    w = createWorker();
    const url = 'https://www.kci.go.kr/kciportal/po/download/FullText';
    seedPaper(w, url, 'paper.hwp');
    const name = await download(
      w,
      { url, finalUrl: url, filename: 'FullText', mime: 'application/octet-stream', referrer: PAPER_PAGE },
      22,
    );
    expect(name).toMatch(/\.pdf$/);
  });
});

describe('보고서 쪽', () => {
  it('보고서 사이트에서 받은 이미지는 그대로 둔다', async () => {
    w = createWorker();
    const url = 'https://www.heritage.go.kr/files/photo.jpg';
    seedReport(w, url);
    expect(
      await download(w, { url, finalUrl: url, filename: 'photo.jpg', mime: 'image/jpeg', referrer: REPORT_PAGE }, 11),
    ).toBeUndefined();
  });

  it('보고서 PDF는 그대로 바꾼다', async () => {
    w = createWorker();
    const url = 'http://116.67.83.213/NEW_PDF/report.pdf';
    seedReport(w, url);
    const name = await download(
      w,
      { url, finalUrl: url, filename: 'report.pdf', mime: 'application/pdf', referrer: REPORT_PAGE },
      11,
    );
    expect(name).toMatch(/보고서 제목.*\.pdf$/);
  });
});
