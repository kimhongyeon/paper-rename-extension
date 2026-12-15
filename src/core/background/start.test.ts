import { afterEach, describe, expect, it, vi } from 'vitest';
import * as messageGuard from '../messaging/guard';
import {
  createActionState,
  decideFilename,
  isReportFirst,
  needsAllowedSites,
  startBackground,
  type BackgroundSide,
  type DownloadItemLike,
  type ExtensionApi,
} from './start';

function side(answer?: unknown, delayMs = 0): BackgroundSide {
  return {
    decide: vi.fn((_item, done) => {
      if (delayMs) setTimeout(() => done(answer), delayMs);
      else done(answer);
    }),
    onMessage: vi.fn(() => false),
    registerListeners: vi.fn(),
  };
}

const PAPER = { filename: '논문.pdf' };
const REPORT = { filename: '보고서.pdf' };

describe('isReportFirst', () => {
  it('주소·최종 주소·referrer 중 하나가 보고서 사이트면 보고서가 먼저다', () => {
    expect(isReportFirst({ url: 'https://www.heritage.go.kr/a.pdf' })).toBe(true);
    expect(isReportFirst({ url: 'https://cdn.example/a.pdf', referrer: 'https://portal.nrich.go.kr/x' })).toBe(true);
    expect(isReportFirst({ url: 'https://www.riss.kr/a.pdf' })).toBe(false);
    expect(isReportFirst({})).toBe(false);
  });
});

describe('needsAllowedSites', () => {
  it('등록 사이트에서 시작된 다운로드는 허용 목록을 기다리지 않는다', () => {
    expect(needsAllowedSites({ url: 'https://www.kci.go.kr/a.pdf' })).toBe(false);
    expect(needsAllowedSites({ url: 'https://cdn.example/a.pdf', referrer: 'https://www.riss.kr/x' })).toBe(false);
    expect(needsAllowedSites({ url: 'blob:https://www.heritage.go.kr/x' })).toBe(false);
    expect(needsAllowedSites({ url: 'https://www-riss-kr-ssl.openlib.uos.ac.kr/a.pdf' })).toBe(true);
    expect(needsAllowedSites({ url: 'https://example.org/a.pdf' })).toBe(true);
  });
});

describe('decideFilename', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('논문 사이트에서는 논문 쪽 제안을 쓴다', async () => {
    await expect(
      decideFilename({ url: 'https://www.riss.kr/a.pdf' }, { paper: side(PAPER), report: side(REPORT) }),
    ).resolves.toEqual({ filename: '논문.pdf', conflictAction: 'uniquify' });
  });

  it('보고서 사이트에서는 보고서 쪽 제안을 쓴다', async () => {
    await expect(
      decideFilename({ url: 'https://www.heritage.go.kr/a.pdf' }, { paper: side(PAPER), report: side(REPORT) }),
    ).resolves.toMatchObject({ filename: '보고서.pdf' });
  });

  it('우선 쪽이 제안하지 않으면 다른 쪽을 쓴다', async () => {
    await expect(
      decideFilename({ url: 'https://www.heritage.go.kr/a.pdf' }, { paper: side(PAPER), report: side() }),
    ).resolves.toMatchObject({ filename: '논문.pdf' });
  });

  it('둘 다 제안하지 않으면 undefined', async () => {
    await expect(decideFilename({ url: 'https://x.test/a.pdf' }, { paper: side(), report: side() })).resolves.toBe(
      undefined,
    );
  });

  it('검사를 통과하지 못한 제안은 버린다', async () => {
    await expect(
      decideFilename(
        { url: 'https://www.riss.kr/a.pdf' },
        { paper: side({ filename: '../x.pdf' }), report: side(REPORT) },
      ),
    ).resolves.toMatchObject({ filename: '보고서.pdf' });
  });

  it('두 쪽 결정을 동시에 시작한다', async () => {
    const paper = side(PAPER, 50);
    const report = side(REPORT, 50);
    const pending = decideFilename({ url: 'https://www.riss.kr/a.pdf' }, { paper, report });
    expect(paper.decide).toHaveBeenCalledTimes(1);
    expect(report.decide).toHaveBeenCalledTimes(1);
    await pending;
  });

  it('전체 상한이 지나면 그때까지 나온 제안으로 정한다', async () => {
    vi.useFakeTimers();
    const never: BackgroundSide = { ...side(), decide: vi.fn() };
    const pending = decideFilename({ url: 'https://www.riss.kr/a.pdf' }, { paper: never, report: side(REPORT) }, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toMatchObject({ filename: '보고서.pdf' });
  });

  it('상한 뒤 우선순위가 높은 제안이 와도 이미 반환한 이름을 바꾸지 않는다', async () => {
    vi.useFakeTimers();
    const received = vi.fn();
    const pending = decideFilename(
      { url: 'https://www.riss.kr/a.pdf' },
      { paper: side(PAPER, 2000), report: side(REPORT) },
      1000,
    ).then(received);
    await vi.advanceTimersByTimeAsync(1000);
    expect(received).toHaveBeenCalledExactlyOnceWith({ filename: '보고서.pdf', conflictAction: 'uniquify' });
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    expect(received).toHaveBeenCalledOnce();
  });
});

function fakeApi() {
  const listeners: {
    determining?: (item: DownloadItemLike, suggest: (s?: unknown) => void) => boolean | void;
    message?: (message: unknown, sender: unknown, sendResponse: (r?: unknown) => void) => unknown;
  } = {};
  const calls: string[] = [];
  const api: ExtensionApi = {
    downloads: { onDeterminingFilename: { addListener: (fn) => void (listeners.determining = fn) } },
    runtime: { id: 'self', onMessage: { addListener: (fn) => void (listeners.message = fn) } },
    action: {
      setBadgeText: ({ text }) => void calls.push(`badge:${text}`),
      setBadgeBackgroundColor: () => undefined,
      setTitle: ({ title }) => void calls.push(`title:${title}`),
    },
  };
  return { api, listeners, calls };
}

describe('createActionState', () => {
  it('둘 다 꺼졌을 때만 OFF 배지를 띄운다', () => {
    const { api, calls } = fakeApi();
    const state = createActionState(api);
    state.report('paper', false);
    expect(calls.at(-2)).toBe('badge:');
    state.report('report', false);
    expect(calls.at(-2)).toBe('badge:OFF');
    expect(calls.at(-1)).toMatch(/꺼짐$/);
    state.report('paper', true);
    expect(calls.at(-2)).toBe('badge:');
  });

  it('상태 조회는 복사본을 반환해 외부 수정으로 실제 배지를 바꾸지 못한다', () => {
    const { api } = fakeApi();
    const state = createActionState(api);
    const snapshot = state.enabled;
    snapshot.paper = false;
    expect(state.enabled).toEqual({ paper: true, report: true });
  });
});

describe('startBackground', () => {
  it('리스너를 하나씩 등록하고 양쪽 registerListeners를 부른다', () => {
    const { api, listeners } = fakeApi();
    const paper = side();
    const report = side();
    startBackground(api, { paper, report });
    expect(listeners.determining).toBeTypeOf('function');
    expect(listeners.message).toBeTypeOf('function');
    expect(paper.registerListeners).toHaveBeenCalledTimes(1);
    expect(report.registerListeners).toHaveBeenCalledTimes(1);
  });

  it('다운로드 리스너는 비동기 응답(true)을 알리고 suggest를 한 번 부른다', async () => {
    const { api, listeners } = fakeApi();
    startBackground(api, { paper: side(PAPER), report: side() });
    const suggest = vi.fn();
    expect(listeners.determining!({ url: 'https://www.riss.kr/a.pdf' }, suggest)).toBe(true);
    await vi.waitFor(() => expect(suggest).toHaveBeenCalledTimes(1));
    expect(suggest).toHaveBeenCalledWith({ filename: '논문.pdf', conflictAction: 'uniquify' });
  });

  it('끄기로 한 사이트에서는 서지 판정과 다운로드 후 자동 보정 모두 건너뛴다', async () => {
    const { api, listeners } = fakeApi();
    const paper = side(PAPER),
      report = side(REPORT);
    const route = vi.fn(),
      suggest = vi.fn();
    startBackground(api, { paper, report }, { skip: async () => true, route, onChanged: vi.fn() });
    listeners.determining!({ url: 'https://www.riss.kr/x.pdf' }, suggest);
    await vi.waitFor(() => expect(suggest).toHaveBeenCalledWith(undefined));
    expect(paper.decide).not.toHaveBeenCalled();
    expect(report.decide).not.toHaveBeenCalled();
    expect(route).not.toHaveBeenCalled();
  });
  it('6.9: 이름을 정한 뒤 hooks.route가 마지막 제안을 정하고, 다운로드 변화는 hooks.onChanged로 간다', async () => {
    const { api, listeners } = fakeApi();
    let changed: ((delta: { id: number; state?: { current?: string } }) => void) | undefined;
    api.downloads.onChanged = { addListener: (fn) => void (changed = fn) };
    const route = vi.fn(async (_item: DownloadItemLike, suggestion: unknown) =>
      suggestion ? (suggestion as never) : { filename: '논문/x.pdf', conflictAction: 'uniquify' as const },
    );
    const onChanged = vi.fn();
    startBackground(api, { paper: side(), report: side() }, { route, onChanged });
    const suggest = vi.fn();
    listeners.determining!({ url: 'https://www.riss.kr/a.pdf', filename: 'x.pdf' }, suggest);
    await vi.waitFor(() => expect(suggest).toHaveBeenCalledTimes(1));
    expect(route).toHaveBeenCalledWith({ url: 'https://www.riss.kr/a.pdf', filename: 'x.pdf' }, undefined);
    expect(suggest).toHaveBeenCalledWith({ filename: '논문/x.pdf', conflictAction: 'uniquify' });
    changed!({ id: 3, state: { current: 'complete' } });
    expect(onChanged).toHaveBeenCalledWith({ id: 3, state: { current: 'complete' } });
  });

  it('6.9: hooks.route가 실패하면 원래 제안을 쓴다', async () => {
    const { api, listeners } = fakeApi();
    startBackground(
      api,
      { paper: side(PAPER), report: side() },
      { route: async () => Promise.reject(new Error('x')), onChanged: vi.fn() },
    );
    const suggest = vi.fn();
    listeners.determining!({ url: 'https://www.riss.kr/a.pdf' }, suggest);
    await vi.waitFor(() => expect(suggest).toHaveBeenCalledWith({ filename: '논문.pdf', conflictAction: 'uniquify' }));
  });

  it('자동 보정 제외 여부를 확인하지 못하면 원래 이름을 유지하고 서지를 적용하지 않는다', async () => {
    const { api, listeners } = fakeApi();
    const paper = side(PAPER);
    const report = side(REPORT);
    const route = vi.fn();
    startBackground(
      api,
      { paper, report },
      {
        skip: async () => {
          throw new Error('storage');
        },
        route,
        onChanged: vi.fn(),
      },
    );
    const suggest = vi.fn();
    listeners.determining!({ url: 'https://www.riss.kr/a.pdf' }, suggest);
    await vi.waitFor(() => expect(suggest).toHaveBeenCalledExactlyOnceWith(undefined));
    expect(paper.decide).not.toHaveBeenCalled();
    expect(report.decide).not.toHaveBeenCalled();
    expect(route).not.toHaveBeenCalled();
  });

  it('다운로드 취소 후 suggest가 오류를 던져도 다른 다운로드는 처리한다', async () => {
    const { api, listeners } = fakeApi();
    startBackground(api, { paper: side(PAPER), report: side() });
    const cancelled = vi.fn(() => {
      throw new Error('download cancelled');
    });
    listeners.determining!({ url: 'https://www.riss.kr/a.pdf' }, cancelled);
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce());
    const next = vi.fn();
    listeners.determining!({ url: 'https://www.riss.kr/b.pdf' }, next);
    await vi.waitFor(() =>
      expect(next).toHaveBeenCalledExactlyOnceWith({ filename: '논문.pdf', conflictAction: 'uniquify' }),
    );
  });

  it('관문을 통과한 메시지만 접두사에 맞는 쪽에 넘기고 그쪽의 반환값(true면 비동기 응답)을 돌려준다', () => {
    const { api, listeners } = fakeApi();
    const paper = side();
    const report = { ...side(), onMessage: vi.fn(() => true) };
    startBackground(api, { paper, report });
    const sendResponse = vi.fn();
    const reportFrame = { id: 'self', url: 'https://www.heritage.go.kr/x', tab: { id: 1 } };
    const message = { type: 'arch-report-page-ready', source: 'heritage', pageUrl: 'https://www.heritage.go.kr/x' };
    expect(listeners.message!(message, reportFrame, sendResponse)).toBe(true);
    expect(report.onMessage).toHaveBeenCalledWith(message, reportFrame, sendResponse);
    expect(paper.onMessage).not.toHaveBeenCalled();
    const paperFrame = { id: 'self', url: 'https://www.riss.kr/x', tab: { id: 1 } };
    expect(
      listeners.message!(
        { type: 'paper-rename-download-context', context: { pageUrl: 'https://www.riss.kr/x' } },
        paperFrame,
        sendResponse,
      ),
    ).toBe(false);
    expect(paper.onMessage).toHaveBeenCalledTimes(1);
    // 받지 않는 종류, 다른 확장, 탭 없는 콘텐츠 메시지는 넘기지 않는다
    expect(listeners.message!({ type: 'unknown' }, paperFrame, sendResponse)).toBe(false);
    expect(listeners.message!(message, { ...reportFrame, id: 'other' }, sendResponse)).toBe(false);
    expect(listeners.message!(message, { id: 'self', url: reportFrame.url }, sendResponse)).toBe(false);
    expect(report.onMessage).toHaveBeenCalledTimes(1);
  });

  it('LLM 배선이 없는 경우 확장 화면의 LLM 상태 요청을 조용히 거절한다', () => {
    const { api, listeners } = fakeApi();
    const paper = side();
    const report = side();
    startBackground(api, { paper, report });
    const respond = vi.fn();
    expect(
      listeners.message!({ type: 'llm-status' }, { id: 'self', url: 'chrome-extension://self/options.html' }, respond),
    ).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(paper.onMessage).not.toHaveBeenCalled();
    expect(report.onMessage).not.toHaveBeenCalled();
  });

  it('발신자 정보가 빠진 메시지는 예외 없이 거절하고 어느 처리기로도 넘기지 않는다', () => {
    const { api, listeners } = fakeApi();
    const paper = side();
    const report = side();
    const llm = { onMessage: vi.fn() };
    startBackground(api, { paper, report, llm });
    const respond = vi.fn();
    expect(listeners.message!({ type: 'llm-status' }, null, respond)).toBe(false);
    expect(respond).not.toHaveBeenCalled();
    expect(llm.onMessage).not.toHaveBeenCalled();
    expect(paper.onMessage).not.toHaveBeenCalled();
    expect(report.onMessage).not.toHaveBeenCalled();
  });

  it('관문이 처리 대상 접두사가 없는 메시지를 넘겨도 어느 처리기로도 전달하지 않는다', () => {
    const { api, listeners } = fakeApi();
    const paper = side();
    const report = side();
    const llm = { onMessage: vi.fn() };
    const guard = vi.spyOn(messageGuard, 'guardMessage').mockReturnValueOnce({
      ok: true,
      message: { type: 'unrecognized-message' },
    });
    try {
      startBackground(api, { paper, report, llm });
      const respond = vi.fn();
      expect(listeners.message!({ type: 'unrecognized-message' }, { id: 'self' }, respond)).toBe(false);
      expect(paper.onMessage).not.toHaveBeenCalled();
      expect(report.onMessage).not.toHaveBeenCalled();
      expect(llm.onMessage).not.toHaveBeenCalled();
      expect(respond).not.toHaveBeenCalled();
    } finally {
      guard.mockRestore();
    }
  });
});
