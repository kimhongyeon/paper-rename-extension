// 5.4(PLAN.md 11.2, 11.6의 1): 자동 실행. 콘텐츠 스크립트가 넘긴 글로 내장 모델이 서지를 추정하고, 그 논문의 다운로드 이름에 쓰인다.
// 백그라운드가 조건을 다시 본다: 등록·허용 사이트의 상세 페이지, 논문마다 한 번, 한 번에 하나, 내장 모델만, 내려받기 시작 안 함.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLlmBackground } from '../../src/core/background/llm-background';
import { createLlmClient } from '../../src/core/llm/client';
import { LLM_TASKS } from '../../src/core/llm/tasks';
import type { LlmProvider } from '../../src/core/llm/provider';
import { paperKeyOf } from '../../src/core/match/user-edits';
import { createWorker, type Loose, type Worker } from '../helpers/worker';
import { fakeProvider } from '../helpers/fake-llm';

const PAGE =
  'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART001';
const DOWNLOAD =
  'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiOrteDown.kci?sereArticleSearchBean.artiId=ART001';
const TEXT = '한국고고학보 제128집 (2023)\n백제 한성기 몽촌토성의 축조 목적과 기능\n김영희, 박철수\n한국고고학회';
const REPLY =
  '{"title":"백제 한성기 몽촌토성의 축조 목적과 기능","authors":["김영희","박철수"],"year":"2023","containerTitle":"한국고고학보"}';

const workers: Worker[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));

/** 엔트리포인트와 같은 배선. 자동 실행이 끝나면 알린다 */
function setup(
  providers: { builtin?: LlmProvider; external?: LlmProvider },
  requestAccess?: (pageUrl: string, tabId: number) => Promise<boolean>,
  auto = false,
) {
  const done: { key: string; saved: boolean }[] = [];
  let resolveNext: (() => void) | undefined;
  const ref: { w?: Worker } = {};
  const llm = createLlmBackground({
    client: createLlmClient({ providers, autoExternal: () => auto }),
    requestAccess,
    ...(requestAccess
      ? {
          autoRuns: {
            session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
            autoExternal: async () => auto,
          },
        }
      : {}),
    tasks: LLM_TASKS,
    estimates: {
      keyFor: (pageUrl, doi, title) =>
        paperKeyOf({ pageUrl, metadata: { doi, titleMain: title } }, ref.w!.paper.extractPaperId),
      has: (key, cb) => ref.w!.paper.hasLlmEstimate(key, cb),
      save: (key, fields, cb, provider) => ref.w!.paper.saveLlmEstimate(key, fields, cb, provider),
    },
    onAutoExtractDone: (key, saved) => {
      done.push({ key, saved });
      resolveNext?.();
    },
  });
  const w = createWorker({ llm });
  ref.w = w;
  workers.push(w);
  const settled = () => new Promise<void>((resolve) => (resolveNext = resolve));
  return { w, done, settled };
}

function autoExtract(
  w: Worker,
  overrides: Record<string, unknown> = {},
  sender: Loose = { tab: { id: 22 }, frameId: 0 },
) {
  w.message({ type: 'llm-auto-extract', pageUrl: PAGE, doi: '', title: '', text: TEXT, ...overrides }, sender);
}

function captureClick(w: Worker) {
  w.message(
    {
      type: 'paper-rename-download-context',
      context: {
        scholarly: true,
        metadata: { authors: [], journalName: '한국고고학보', year: '2023', source: 'KCI', titleMain: '' },
        pageUrl: PAGE,
        downloadUrl: DOWNLOAD,
        originalFilename: 'download.pdf',
        capturedAt: Date.now(),
      },
    },
    { tab: { id: 22 }, frameId: 0 },
  );
}

describe('자동 실행(5.4)', () => {
  it.each([
    [true, true],
    [true, false],
    [false, false],
  ])('권한으로 멈춘 실행만 팝업으로 이어간다 (자동 동의 %s, 승인 %s)', async (auto, accepted) => {
    const external = fakeProvider({ kind: 'external', replies: [REPLY] });
    let unlocked = false;
    const ready = external.status;
    external.status = async () =>
      unlocked ? ready() : { available: false, reason: 'locked', capabilities: { vision: true, maxInputTokens: 4000 } };
    const request = vi.fn(async () => {
      unlocked = accepted;
      return accepted;
    });
    const { w, done, settled } = setup({ external }, request, auto);
    const finished = settled();
    autoExtract(w);
    await finished;
    expect(request).toHaveBeenCalledTimes(auto ? 1 : 0);
    if (auto) expect(request).toHaveBeenCalledWith(PAGE, 22);
    expect(external.calls).toHaveLength(accepted ? 1 : 0);
    expect(done[0]?.saved).toBe(accepted);
  });

  it('상세 페이지의 글로 추정한 서지가 그 논문의 다운로드 이름에 쓰인다', async () => {
    const builtin = fakeProvider({ replies: [REPLY] });
    const { w, done, settled } = setup({ builtin });
    const finished = settled();
    autoExtract(w);
    await finished;
    expect(done).toEqual([{ key: expect.stringMatching(/^id:www\.kci\.go\.kr:/), saved: true }]);
    // 5.11: 자동 실행(내장 모델)이 만든 추정은 builtin으로 적힌다(팝업이 "외부 모델로 다시 시도"를 보인다)
    expect(w.data.paperRenameLlmEstimates[done[0]!.key].provider).toBe('builtin');
    captureClick(w);
    const [result] = await w.download({
      id: 1,
      url: DOWNLOAD,
      finalUrl: DOWNLOAD,
      referrer: PAGE,
      filename: 'download.pdf',
      mime: 'application/pdf',
      tabId: 22,
    });
    expect(result?.filename).toContain('백제 한성기 몽촌토성의 축조 목적과 기능');
    expect(result?.filename).toContain('김영희');
  });

  it('논문마다 한 번만 부른다', async () => {
    const builtin = fakeProvider({ replies: [REPLY] });
    const { w, settled } = setup({ builtin });
    const finished = settled();
    autoExtract(w);
    await finished;
    autoExtract(w);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(builtin.calls).toHaveLength(1);
  });

  it('첫 화면·목록 화면·학술 사이트가 아닌 곳은 부르지 않는다', async () => {
    const builtin = fakeProvider({ replies: [REPLY] });
    const { w } = setup({ builtin });
    autoExtract(
      w,
      { pageUrl: 'https://www.riss.kr/search/Search.do?query=x' },
      { tab: { id: 22 }, frameId: 0, url: 'https://www.riss.kr/search/Search.do?query=x' },
    );
    autoExtract(
      w,
      { pageUrl: 'https://www.kci.go.kr/kciportal/main.kci' },
      { tab: { id: 22 }, frameId: 0, url: 'https://www.kci.go.kr/kciportal/main.kci' },
    );
    autoExtract(
      w,
      { pageUrl: 'https://blog.example.com/post/1' },
      { tab: { id: 22 }, frameId: 0, url: 'https://blog.example.com/post/1' },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(builtin.calls).toHaveLength(0);
  });

  it('자동 실행은 내장 모델만: 외부 모델이 있어도 부르지 않는다. 내장이 내려받기 전이면 아무것도 하지 않는다', async () => {
    const builtin = fakeProvider({ available: false, reason: 'needs-download' });
    const external = fakeProvider({ kind: 'external', replies: [REPLY] });
    const { w, done, settled } = setup({ builtin, external });
    const finished = settled();
    autoExtract(w);
    await finished;
    expect(done[0]?.saved).toBe(false);
    expect(external.calls).toHaveLength(0);
    expect(builtin.calls).toHaveLength(0);
  });

  it('팝업(확장 페이지)에서 보낸 자동 실행 메시지는 받지 않는다', async () => {
    const builtin = fakeProvider({ replies: [REPLY] });
    const { w } = setup({ builtin });
    autoExtract(w, {}, { id: w.chrome.runtime.id, url: `chrome-extension://${w.chrome.runtime.id}/popup.html` });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(builtin.calls).toHaveLength(0);
  });
});
