// 5.4(PLAN.md 11.6의 1): AI 추정 서지가 그 논문의 다운로드 이름에 쓰인다. 빈 칸만 채우고(페이지 값을 덮지 않는다),
// 고친 값이 그 위에 얹힌다. 결정 경로는 저장된 추정을 읽기만 한다(모델을 부르지도, 기다리지도 않는다).
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker, type Loose, type Worker } from '../helpers/worker';

const workers: Worker[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));
const worker = () => {
  const w = createWorker();
  workers.push(w);
  return w;
};

const PAGE = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
const DOWNLOAD = 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1';
const POPUP = (w: Worker) => ({ id: w.chrome.runtime.id, url: `chrome-extension://${w.chrome.runtime.id}/popup.html` });

function capture(w: Worker, metadata: Record<string, unknown>) {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { authors: ['홍길동'], year: '2025', journalName: '학술지', source: 'RISS', ...metadata },
        pageUrl: PAGE,
        downloadUrl: DOWNLOAD,
        originalFilename: 'FullText.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

function send(w: Worker, payload: Loose, sender: Loose = POPUP(w)): Loose {
  let response: Loose;
  w.chrome.runtime.onMessage.listeners.forEach((fn) => fn(payload, sender, (value: Loose) => (response = value)));
  return response;
}
// 제목이 없는 페이지는 백그라운드에 페이지 정보가 없어(첫 정보는 제목이 있어야 보낸다) 팝업이 페이지에 직접 묻는다.
// 그래서 팝업은 열쇠 대신 주소·원래 제목(빈 값)을 보낸다. 다운로드 때의 컨텍스트와 같은 열쇠가 된다.
const TARGET = { pageUrl: PAGE, title: '' };
const estimate = (w: Worker, fields: Record<string, unknown>) =>
  send(w, { type: 'paper-rename-set-llm-estimate', target: TARGET, fields });
const readEstimate = (w: Worker) => send(w, { type: 'paper-rename-get-llm-estimate', target: TARGET });

async function download(w: Worker): Promise<string | undefined> {
  const [result] = await w.download({
    id: 7,
    url: DOWNLOAD,
    finalUrl: DOWNLOAD,
    referrer: PAGE,
    filename: 'FullText.pdf',
    mime: 'application/pdf',
    tabId: 22,
  });
  return result?.filename;
}

describe('AI 추정 서지(5.4)', () => {
  it('제목이 없는 논문은 AI가 추정한 제목으로 이름을 짓고, 팝업에는 "AI 추정"으로 보인다', async () => {
    const w = worker();
    capture(w, { titleMain: '' });
    expect(estimate(w, { titleMain: 'AI가 읽은 제목' })).toMatchObject({ success: true });
    expect(await download(w)).toContain('AI가 읽은 제목');
    expect(readEstimate(w)).toEqual({ success: true, fields: { titleMain: 'AI가 읽은 제목' } });
  });

  it('페이지에서 읽은 값은 덮지 않는다(빈 칸만 채운다)', async () => {
    const w = worker();
    capture(w, { titleMain: '' });
    estimate(w, { titleMain: 'AI 제목', authors: ['다른 사람'], year: '1999' });
    const name = await download(w);
    expect(name).toContain('홍길동');
    expect(name).toContain('2025');
    expect(name).not.toContain('다른 사람');
    expect(name).not.toContain('1999');
  });

  it('고친 값이 AI 추정보다 앞선다', async () => {
    const w = worker();
    capture(w, { titleMain: '' });
    estimate(w, { titleMain: 'AI 제목' });
    send(w, {
      type: 'paper-rename-set-user-edits',
      target: TARGET,
      edits: { titleMain: '고친 제목' },
    });
    expect(await download(w)).toContain('고친 제목');
  });

  it('추정이 없으면 그대로(기다리지 않는다), 스키마에 맞지 않는 추정·웹 페이지에서 온 저장은 받지 않는다', async () => {
    const w = worker();
    capture(w, { titleMain: '' });
    expect(
      send(w, {
        type: 'paper-rename-set-llm-estimate',
        target: TARGET,
        fields: { evil: 'x' },
      }),
    ).toMatchObject({
      success: false,
    });
    const page = { id: w.chrome.runtime.id, url: PAGE, tab: { id: 22 }, frameId: 0 };
    expect(
      send(
        w,
        {
          type: 'paper-rename-set-llm-estimate',
          target: TARGET,
          fields: { titleMain: '웹 페이지가 넣은 제목' },
        },
        page,
      ),
    ).toBeUndefined();
    const name = await download(w);
    expect(name).not.toContain('웹 페이지가 넣은 제목');
    expect(name).toContain('홍길동');
  });

  it('워커가 다시 떠도 추정이 남는다(session)', async () => {
    const w = worker();
    capture(w, { titleMain: '' });
    estimate(w, { titleMain: 'AI 제목' });
    const restarted = createWorker({ data: w.data });
    workers.push(restarted);
    capture(restarted, { titleMain: '' });
    const [result] = await restarted.download({
      id: 8,
      url: DOWNLOAD,
      finalUrl: DOWNLOAD,
      referrer: PAGE,
      filename: 'FullText.pdf',
      mime: 'application/pdf',
      tabId: 22,
    });
    expect(result?.filename).toContain('AI 제목');
  });

  it('페이지 정보가 백그라운드에 있는 논문(제목은 있고 저자가 없음)은 탭 정보에 AI 추정이 얹혀 보인다', () => {
    const w = worker();
    capture(w, { titleMain: '페이지 제목', authors: [] });
    const info = send(w, { type: 'paper-rename-get-tab-page-info', tabId: 22 });
    send(w, {
      type: 'paper-rename-set-llm-estimate',
      target: { paperKey: info.paperKey },
      fields: { titleMain: 'AI 제목', authors: ['AI 저자'] },
    });
    const after = send(w, { type: 'paper-rename-get-tab-page-info', tabId: 22 });
    expect(after.metadata).toMatchObject({ titleMain: '페이지 제목', authors: ['AI 저자'] });
    expect(after.sources).toMatchObject({ titleMain: 'page', authors: 'llm' });
  });

  it('5.11: 추정을 만든 쪽을 저장해 탭 정보·추정 응답에 싣는다(모르는 값은 버린다)', () => {
    const w = worker();
    capture(w, { titleMain: '페이지 제목', authors: [] });
    const info = send(w, { type: 'paper-rename-get-tab-page-info', tabId: 22 });
    send(w, {
      type: 'paper-rename-set-llm-estimate',
      target: { paperKey: info.paperKey },
      fields: { authors: ['AI 저자'] },
      provider: 'builtin',
    });
    expect(send(w, { type: 'paper-rename-get-tab-page-info', tabId: 22 }).estimateProvider).toBe('builtin');
    expect(send(w, { type: 'paper-rename-get-llm-estimate', target: { paperKey: info.paperKey } }).provider).toBe(
      'builtin',
    );
    send(w, {
      type: 'paper-rename-set-llm-estimate',
      target: { paperKey: info.paperKey },
      fields: { authors: ['AI 저자'] },
      provider: 'evil',
    });
    expect(send(w, { type: 'paper-rename-get-tab-page-info', tabId: 22 }).estimateProvider).toBeUndefined();
  });
});
