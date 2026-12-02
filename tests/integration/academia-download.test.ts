// 4.10(PLAN.md 10.4): 아카데미아의 첨부 다운로드는 www.academia.edu/attachments/<번호>/download_file에서 다른 호스트(CDN)로
// 넘어간다(V13. 실제 CDN 호스트는 확인하지 않았다). 다운로드의 처음 주소(url)가 누른 링크와 같으면 넘어간 뒤의 주소(finalUrl)가
// 달라도 그 화면의 서지로 이름을 바꾼다.
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

const workers: ReturnType<typeof createWorker>[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

const WORK = 'https://www.academia.edu/150000001/Graph_neural_networks_for_coastal_sediment_transport_modelling';
const ATTACHMENT = 'https://www.academia.edu/attachments/131000001/download_file';
const CDN = 'https://cdn.academia-files.example/131000001/3-libre.pdf?Expires=1&Signature=x';
const TITLE = 'Graph neural networks for coastal sediment transport modelling';

function worker() {
  const w = createWorker();
  workers.push(w);
  return w;
}

function capture(w: ReturnType<typeof createWorker>, downloadUrl: string, ageMs = 0) {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: {
          authors: [],
          titleMain: TITLE,
          journalName: 'Coastal Engineering Letters',
          year: '2025',
          doi: '10.5555/CEL.2025.0417',
          source: 'unknown',
          language: 'en',
          pageUrl: WORK,
        },
        pageUrl: WORK,
        downloadUrl,
        originalFilename: '3.pdf',
        capturedAt: Date.now() - ageMs,
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

async function download(w: ReturnType<typeof createWorker>, item: Record<string, unknown>) {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    filename: '3-libre.pdf',
    mime: 'application/pdf',
    tabId: 22,
    ...item,
  })) as ({ filename: string } | undefined)[];
  return results[0]?.filename ?? '';
}

it('첨부 링크를 눌러 CDN으로 넘어간 다운로드는 그 화면의 서지로 이름을 바꾼다', async () => {
  const w = worker();
  capture(w, ATTACHMENT);
  expect(await download(w, { url: ATTACHMENT, finalUrl: CDN, referrer: WORK })).toContain(TITLE);
});

it('주소 없는 단추(스크립트)로 같은 탭에서 받은 CDN 다운로드도 화면의 서지로 바꾼다(referrer가 논문 화면)', async () => {
  const w = worker();
  capture(w, '');
  expect(await download(w, { url: CDN, finalUrl: CDN, referrer: WORK })).toContain(TITLE);
});

// 방금 담김"이라는 약한 근거로 그 정보를 쓴다(새 창 뷰어를 위한 기존 설계, 4.10에서 바꾸지 않았다). 그래서 10초 전에 담긴 것으로 본다.
it('다운로드 항목에 탭이 없어도 논문 화면에서 누른 첨부는 그 서지로 바꾼다', async () => {
  const w = worker();
  capture(w, ATTACHMENT, 10_000);
  expect(await download(w, { url: ATTACHMENT, finalUrl: CDN, referrer: WORK, tabId: -1 })).toContain(TITLE);
});
