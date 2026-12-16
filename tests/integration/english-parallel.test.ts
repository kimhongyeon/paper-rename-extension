// 5.7: 추출이 담은 영어 병기(titleEn·journalEn·authorsEn)가 백그라운드를 거쳐 팝업의 탭 정보까지 가고,
// 다운로드 이름에는 쓰이지 않는다.
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker, type Loose, type Worker } from '../helpers/worker';

const workers: Worker[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

const PAGE = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
const DOWNLOAD = 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1';

describe('영어 병기 전달(5.7)', () => {
  it('탭 정보에 남고, 다운로드 이름은 한국어 값으로 짓는다', async () => {
    const w = createWorker();
    workers.push(w);
    w.message(
      {
        type: 'paper-rename-download-context',
        context: {
          scholarly: true,
          metadata: {
            titleMain: '한국 고대 성곽의 축조 기법',
            authors: ['김철수', '이영희'],
            year: '2023',
            journalName: '한국성곽학보',
            source: 'RISS',
            titleEn: 'A Study on Construction Techniques of Ancient Korean Fortresses',
            journalEn: 'Journal of Korean Fortress Studies',
            authorsEn: ['Kim Cheolsu', 'Lee Younghee'],
          },
          pageUrl: PAGE,
          downloadUrl: DOWNLOAD,
          originalFilename: 'FullText.pdf',
          capturedAt: Date.now(),
        },
      },
      { tab: { id: 22 }, frameId: 0 },
    );
    let info: Loose;
    w.chrome.runtime.onMessage.listeners.forEach((fn) =>
      fn(
        { type: 'paper-rename-get-tab-page-info', tabId: 22 },
        { id: w.chrome.runtime.id, url: `chrome-extension://${w.chrome.runtime.id}/popup.html` },
        (value: Loose) => (info = value),
      ),
    );
    expect(info.metadata).toMatchObject({
      titleEn: 'A Study on Construction Techniques of Ancient Korean Fortresses',
      journalEn: 'Journal of Korean Fortress Studies',
      authorsEn: ['Kim Cheolsu', 'Lee Younghee'],
    });
    const [result] = await w.download({
      id: 7,
      url: DOWNLOAD,
      finalUrl: DOWNLOAD,
      referrer: PAGE,
      filename: 'FullText.pdf',
      mime: 'application/pdf',
      tabId: 22,
    });
    expect(result?.filename).toContain('한국 고대 성곽의 축조 기법');
    expect(result?.filename).not.toContain('Fortresses');
  });
});
