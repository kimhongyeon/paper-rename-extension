// 4.10 회귀 확인: 논문 ID가 없는 국내 사이트(KRM)에서 상세 화면 → 같은 탭이 같은 호스트의 뷰어로 옮겨 감 → 뷰어에서 받은 파일은
// 상세 화면의 서지로 이름이 바뀐다(다운로드 항목에 탭이 없는 실제 크롬 모양, 담은 지 10초). 아카데미아 프로필 고침이 이 경로를 막지 않는다.
import { afterEach, expect, it } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';

const workers: ReturnType<typeof createWorker>[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

const DETAIL = 'https://www.krm.or.kr/krmts/search/detailview/research.html?dbGubun=SD&m201_id=10012345';
const VIEWER = 'https://www.krm.or.kr/krmts/viewer/view.html?m201_id=10012345';
const DOWNLOAD = 'https://www.krm.or.kr/krmts/viewer/download.do?file=report.pdf';
const TITLE = '조선 후기 향촌 사회의 변동';

it('상세 화면 → 같은 탭 뷰어 → 뷰어에서 받은 파일은 상세 화면의 서지로 바꾼다', async () => {
  const w = createWorker();
  workers.push(w);
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { authors: ['홍길동'], titleMain: TITLE, year: '2020', source: 'KRM', pageUrl: DETAIL },
        pageUrl: DETAIL,
        downloadUrl: '',
        originalFilename: '',
        capturedAt: Date.now() - 10_000,
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
  w.chrome.tabs.onUpdated.listeners.forEach((fn: (...args: unknown[]) => void) =>
    fn(22, { url: VIEWER }, { id: 22, url: VIEWER }),
  );
  const results = (await w.download({
    id: 1,
    url: DOWNLOAD,
    finalUrl: DOWNLOAD,
    referrer: VIEWER,
    filename: 'report.pdf',
    mime: 'application/pdf',
    tabId: -1,
  })) as ({ filename: string } | undefined)[];
  expect(results[0]?.filename ?? '').toContain(TITLE);
});
