// B11(PLAN.md 8절, 9.5, 3.10): 팝업에서 고친 서지가 그 논문의 다운로드 이름에 쓰인다.
// 고친 값은 수집한 정보와 따로(논문 열쇠별로, session에) 둔다. 다시 수집돼도, 워커가 다시 떠도, Crossref가 빈 칸을
// 채워도 사용자의 값이 남는다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker } from '../legacy/helpers/worker';
import { DEFAULT_SETTINGS } from '../../src/core/config/settings';

type Worker = ReturnType<typeof createWorker>;
const workers: Worker[] = [];
afterEach(() => {
  workers.splice(0).forEach((w) => w.dispose());
  vi.unstubAllGlobals();
});
function worker(options: Parameters<typeof createWorker>[0] = {}): Worker {
  const w = createWorker(options);
  workers.push(w);
  return w;
}

const PAGE_A = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
const PAGE_B = 'https://www.riss.kr/search/detail/DetailView.do?control_no=B2';
const DOWNLOAD = 'https://www.riss.kr/search/download/FullTextDownload.do?control_no=A1';

function capture(w: Worker, pageUrl: string, metadata: Record<string, unknown>, tabId = 22): void {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { authors: ['홍길동'], year: '2025', journalName: '학술지', source: 'RISS', ...metadata },
        pageUrl,
        downloadUrl: pageUrl.replace('detail/DetailView', 'download/FullTextDownload'),
        originalFilename: 'FullText.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: tabId }, frameId: 0 },
  );
}

function setEdits(w: Worker, pageUrl: string, edits: Record<string, unknown>, sender?: unknown) {
  let response: unknown;
  w.chrome.runtime.onMessage.listeners.forEach((fn: (m: unknown, s: unknown, r: (v: unknown) => void) => void) =>
    fn(
      { type: 'paper-rename-set-user-edits', target: { pageUrl }, edits },
      sender ?? { id: w.chrome.runtime.id, url: `chrome-extension://${w.chrome.runtime.id}/popup.html` },
      (value) => {
        response = value;
      },
    ),
  );
  return response as { success: boolean; paperKey?: string } | undefined;
}

async function download(w: Worker, url = DOWNLOAD, tabId = 22): Promise<string | undefined> {
  const results = (await w.download({
    id: Math.floor(Math.random() * 1e9),
    url,
    finalUrl: url,
    referrer: url.replace('download/FullTextDownload', 'detail/DetailView'),
    filename: 'FullText.pdf',
    mime: 'application/pdf',
    tabId,
  })) as ({ filename: string } | undefined)[];
  return results[0]?.filename;
}

describe('팝업에서 고친 서지(B11)', () => {
  it('고친 제목이 다운로드 이름에 쓰인다', async () => {
    const w = worker();
    capture(w, PAGE_A, { titleMain: '잘못 읽은 제목' });
    expect(setEdits(w, PAGE_A, { titleMain: '고친 제목' })).toMatchObject({ success: true });
    const name = await download(w);
    expect(name).toContain('고친 제목');
    expect(name).not.toContain('잘못 읽은 제목');
  });

  it('페이지를 다시 수집해도 고친 값이 남는다', async () => {
    const w = worker();
    capture(w, PAGE_A, { titleMain: '잘못 읽은 제목' });
    setEdits(w, PAGE_A, { titleMain: '고친 제목' });
    capture(w, PAGE_A, { titleMain: '잘못 읽은 제목' });
    expect(await download(w)).toContain('고친 제목');
  });

  it('워커가 다시 떠도(session) 고친 값이 남는다', async () => {
    const first = worker();
    capture(first, PAGE_A, { titleMain: '잘못 읽은 제목' });
    setEdits(first, PAGE_A, { titleMain: '고친 제목' });
    await new Promise((resolve) => setTimeout(resolve, 400)); // 컨텍스트 저장(디바운스)
    const restarted = worker({ data: first.data });
    expect(await download(restarted)).toContain('고친 제목');
  });

  it('같은 탭에서 다른 논문으로 옮기면 고친 값을 쓰지 않는다', async () => {
    const w = worker();
    capture(w, PAGE_A, { titleMain: '첫 논문' });
    setEdits(w, PAGE_A, { titleMain: '고친 첫 논문' });
    capture(w, PAGE_B, { titleMain: '둘째 논문' });
    const name = await download(w, PAGE_B.replace('detail/DetailView', 'download/FullTextDownload'));
    expect(name).toContain('둘째 논문');
    expect(name).not.toContain('고친 첫 논문');
  });

  it('지운 칸은 Crossref가 다시 채우지 않는다', async () => {
    const work = {
      message: { 'container-title': ['크로스레프 학술지'], volume: '75', issued: { 'date-parts': [[2023]] } },
    };
    const body = JSON.stringify(work);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, headers: new Headers(), text: async () => body, json: async () => work })),
    );
    const w = worker({ data: { settings: { ...structuredClone(DEFAULT_SETTINGS), useCrossref: true } } });
    setEdits(w, PAGE_A, { journalName: '' });
    capture(w, PAGE_A, { titleMain: '고구려 산성의 축조 기법', journalName: '', doi: '10.1234/abc' });
    await vi.waitFor(() => {
      const contexts = w.paper._state.pendingContexts as Array<{ context: { metadata: Record<string, unknown> } }>;
      expect(contexts.at(-1)?.context.metadata.volume).toBe('75');
    });
    const info = w.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }, undefined) as unknown as {
      sources: Record<string, string>;
    };
    expect(info.sources.journalName).toBe('user');
    expect(info.sources.volume).toBe('crossref');
    expect(info.sources.titleMain).toBe('page');
    const name = (await download(w)) as string;
    expect(name).not.toContain('크로스레프 학술지');
    expect(name).toContain('75');
  });

  it('팝업용 정보에 고친 값을 얹은 서지, 원래 값, 고친 값, 출처를 준다', () => {
    const w = worker();
    capture(w, PAGE_A, { titleMain: '잘못 읽은 제목' });
    setEdits(w, PAGE_A, { titleMain: '고친 제목', authors: ['김철수', ''] });
    const info = w.message({ type: 'paper-rename-get-tab-page-info', tabId: 22 }, undefined) as unknown as Record<
      string,
      unknown
    >;
    expect(info).toMatchObject({
      success: true,
      metadata: { titleMain: '고친 제목', authors: ['김철수'] },
      original: { titleMain: '잘못 읽은 제목', authors: ['홍길동'] },
      edits: { titleMain: '고친 제목', authors: ['김철수'] },
      sources: { titleMain: 'user', authors: 'user', year: 'page' },
      pageUrl: PAGE_A,
    });
  });

  it('빈 수정을 보내면 고친 값을 지운다(원래 값으로 되돌리기)', async () => {
    const w = worker();
    capture(w, PAGE_A, { titleMain: '원래 제목' });
    setEdits(w, PAGE_A, { titleMain: '고친 제목' });
    setEdits(w, PAGE_A, {});
    expect(await download(w)).toContain('원래 제목');
  });

  it('웹 페이지(콘텐츠 스크립트)가 보낸 수정은 받지 않는다', async () => {
    const w = worker();
    capture(w, PAGE_A, { titleMain: '원래 제목' });
    const response = setEdits(
      w,
      PAGE_A,
      { titleMain: '가짜 제목' },
      { id: w.chrome.runtime.id, tab: { id: 22 }, url: PAGE_A },
    );
    expect(response).toBeUndefined();
    expect(await download(w)).toContain('원래 제목');
  });

  it('모르는 필드나 너무 긴 값은 받지 않는다', () => {
    const w = worker();
    expect(setEdits(w, PAGE_A, { pageUrl: 'https://evil.example' })).toEqual({ success: false });
    expect(setEdits(w, PAGE_A, { titleMain: 'x'.repeat(600) })).toEqual({ success: false });
    expect(setEdits(w, 'not a url', { titleMain: '제목' })).toEqual({ success: false });
  });
});
