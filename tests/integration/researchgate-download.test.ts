// 4.9(PLAN.md 10.4): 리서치게이트 상세 화면에는 본 논문과 다른 논문의 "Download" 링크가 함께 있다(V12).
// 다운로드 주소의 논문 번호가 화면의 번호와 다르면 그 화면의 서지로 이름을 바꾸지 않는다(백그라운드 쪽).
// 콘텐츠 스크립트가 어느 downloadUrl을 담는지는 여기서 보지 않는다: 다른 논문 링크를 눌러 이 화면의 서지가 담겨 와도
// 백그라운드가 번호로 거른다는 것을 본다(가장 나쁜 경우를 흉내 낸다).
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

const workers: ReturnType<typeof createWorker>[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

const PAGE_A =
  'https://www.researchgate.net/publication/390000001_Graph_neural_networks_for_coastal_sediment_transport_modelling';
const PDF_A =
  'https://www.researchgate.net/publication/journal/Coastal-Engineering-Letters-1234-5678/publication/390000001_Graph_neural_networks_for_coastal_sediment_transport_modelling/links/0123456789abcdef01234567/Graph-neural-networks-for-coastal-sediment-transport-modelling.pdf?origin=publication_detail';
const PDF_B =
  'https://www.researchgate.net/publication/journal/Ocean-Modelling-9999-0000/publication/390000002_Wave_driven_erosion_benchmarks/links/fedcba9876543210fedcba98/Wave-driven-erosion-benchmarks.pdf?origin=publication_list';
const PROFILE = 'https://www.researchgate.net/profile/Mira-Halden';
const TITLE_A = 'Graph neural networks for coastal sediment transport modelling';

function worker() {
  const w = createWorker();
  workers.push(w);
  return w;
}

/** 화면 A의 서지를 담은 정보(클릭한 링크의 주소를 downloadUrl로) */
function capture(w: ReturnType<typeof createWorker>, downloadUrl: string) {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: {
          authors: [],
          titleMain: TITLE_A,
          journalName: 'Coastal Engineering Letters',
          year: '2025',
          doi: '10.5555/cel.2025.0417',
          source: 'unknown',
          language: 'en',
          pageUrl: PAGE_A,
        },
        pageUrl: PAGE_A,
        downloadUrl,
        originalFilename: '',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

async function download(w: ReturnType<typeof createWorker>, url: string, referrer: string) {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    url,
    finalUrl: url,
    referrer,
    filename: url.split('/').pop()?.split('?')[0],
    mime: 'application/pdf',
    tabId: 22,
  })) as ({ filename: string } | undefined)[];
  return results[0]?.filename ?? '';
}

it('본 논문의 Download는 그 화면의 서지로 이름을 바꾼다', async () => {
  const w = worker();
  capture(w, PDF_A);
  expect(await download(w, PDF_A, PAGE_A)).toContain(TITLE_A);
});

it('같은 화면의 다른 논문 Download는 이 화면의 서지를 쓰지 않는다(그 링크를 눌러 이 화면 서지가 담겨 와도)', async () => {
  const w = worker();
  capture(w, PDF_A);
  capture(w, PDF_B);
  expect(await download(w, PDF_B, PAGE_A)).not.toContain(TITLE_A);
});

it('같은 탭이 프로필 화면으로 옮겨 간 뒤 받은 다른 논문에도 앞 화면의 서지를 쓰지 않는다', async () => {
  const w = worker();
  capture(w, PDF_A);
  w.chrome.tabs.onUpdated.listeners.forEach((fn: (...args: unknown[]) => void) =>
    fn(22, { url: PROFILE }, { id: 22, url: PROFILE }),
  );
  expect(await download(w, PDF_B, PROFILE)).not.toContain(TITLE_A);
});
