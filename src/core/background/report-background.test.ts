import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReportBackground } from './report-background';
import { REPORT_MESSAGES } from '../messaging/messages';
import * as filename from '../format/filename';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('보고서 다운로드 이름 결정', () => {
  it('임시 저장소가 없으면 수집 메시지를 안전하게 처리하고 프레임 출처만 기억한다', () => {
    vi.stubGlobal('chrome', { runtime: {} });
    const background = createReportBackground();
    expect(() => background.onMessage(null, null, vi.fn())).not.toThrow();
    expect(() =>
      background.onMessage(
        {
          type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
          metadata: { url: 'https://www.e-minwon.go.kr/report/1', reportTitle: '보고서' },
        },
        { tab: { id: 8 }, frameId: 2 },
        vi.fn(),
      ),
    ).not.toThrow();
    expect(background._state.tabSources['8']).toMatchObject({
      pageUrl: 'https://www.e-minwon.go.kr/report/1',
      frames: { '2': { pageUrl: 'https://www.e-minwon.go.kr/report/1' } },
    });
  });

  it.each(['missing', 'throws'])('운영체제 정보가 %s여도 보고서 파일명의 바이트 길이를 제한한다', (condition) => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    vi.stubGlobal(
      'navigator',
      condition === 'missing'
        ? undefined
        : {
            get userAgentData() {
              throw new Error('platform unavailable');
            },
          },
    );
    const background = createReportBackground();
    const url = 'https://www.khs.go.kr/report.pdf';
    background.onMessage(
      {
        type: REPORT_MESSAGES.DOWNLOAD_CONTEXT,
        context: { pageUrl: url, downloadUrl: url, reportTitle: '발굴조사'.repeat(45) },
      },
      { tab: { id: 3 }, frameId: 0 },
      vi.fn(),
    );
    const decide = vi.fn();
    background.decideReportFilename({ url, filename: 'report.pdf', tabId: 3 }, decide);
    expect(decide).toHaveBeenCalledOnce();
    const filename = (decide.mock.calls[0]?.[0] as { filename: string }).filename;
    expect(filename).toContain('발굴조사');
    expect(new TextEncoder().encode(filename).length).toBeLessThanOrEqual(235);
  });

  it.each([
    ['최신 운영체제 정보', { userAgentData: { platform: 'Windows' }, platform: 'MacIntel' }, true],
    ['사용자 에이전트', { platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, true],
    ['정보 없음', { platform: '', userAgent: '' }, false],
  ])('%s로 운영체제를 판별해 보고서 파일명 길이를 제한한다', (_label, navigatorInfo, windows) => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    vi.stubGlobal('navigator', navigatorInfo);
    const background = createReportBackground();
    const url = 'https://www.khs.go.kr/report.pdf';
    background.onMessage(
      {
        type: REPORT_MESSAGES.DOWNLOAD_CONTEXT,
        context: { pageUrl: url, downloadUrl: url, reportTitle: '발굴조사'.repeat(60) },
      },
      { tab: { id: 3 }, frameId: 0 },
      vi.fn(),
    );
    const decide = vi.fn();
    background.decideReportFilename({ url, filename: 'report.pdf', tabId: 3 }, decide);
    const result = (decide.mock.calls[0]?.[0] as { filename: string }).filename;
    expect(result).toContain('발굴조사');
    expect(result.length).toBeLessThanOrEqual(180);
    const byteLength = new TextEncoder().encode(result).length;
    if (windows) expect(byteLength).toBeGreaterThan(235);
    else expect(byteLength).toBeLessThanOrEqual(235);
  });

  it('보고서 상태 표시를 위임하지 않은 경우 툴바에 끄기 상태를 표시한다', () => {
    const action = { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setTitle: vi.fn() };
    vi.stubGlobal('chrome', { action });
    const background = createReportBackground();
    background.updateActionState({ enabled: false });
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: 'OFF' });
    expect(action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#9b5b1c' });
    expect(action.setTitle).toHaveBeenCalledWith({ title: expect.any(String) });
    background.updateActionState({ enabled: true });
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    vi.stubGlobal('chrome', { action: {} });
    expect(() => background.updateActionState({ enabled: false })).not.toThrow();
  });

  it.each([null, {}, { enabled: 'false' }])('부분 설정 %j에 유효한 켜짐 값이 없으면 기본 설정을 유지한다', (value) => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground();
    background._state.setSettings(value);
    const url = 'https://www.khs.go.kr/report.pdf';
    background.onMessage(
      {
        type: REPORT_MESSAGES.DOWNLOAD_CONTEXT,
        context: { pageUrl: url, downloadUrl: url, reportTitle: '왕궁리 보고서' },
      },
      { tab: { id: 3 }, frameId: 0 },
      vi.fn(),
    );
    const decide = vi.fn();
    background.decideReportFilename({ url, filename: 'report.pdf', tabId: 3 }, decide);
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('왕궁리 보고서') }),
    );
  });

  it.each(['empty', 'error'] as const)('보고서 파일명 생성 결과가 %s일 때 원래 다운로드 이름을 유지한다', (failure) => {
    vi.stubGlobal('chrome', { runtime: {} });
    const render = vi.spyOn(filename, 'renderReportFilename');
    if (failure === 'empty') render.mockReturnValue('');
    else
      render.mockImplementation(() => {
        throw new Error('invalid template');
      });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const background = createReportBackground();
      const url = 'https://www.khs.go.kr/files/report.pdf';
      background.onMessage(
        { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { pageUrl: url, downloadUrl: url, reportTitle: '보고서' } },
        { tab: { id: 3 }, frameId: 0 },
        vi.fn(),
      );
      const decide = vi.fn();
      background.decideReportFilename({ id: 17, url, filename: 'original.pdf', tabId: 3 }, decide);
      expect(render).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(failure === 'empty' ? 'rendered filename is empty' : 'filename handler error'),
        expect.objectContaining({ downloadId: 17 }),
      );
    } finally {
      render.mockRestore();
      warn.mockRestore();
    }
  });

  it('경고 출력 기능이 없어도 보고서 파일명 생성 실패 시 다운로드를 계속한다', () => {
    vi.stubGlobal('chrome', { runtime: {} });
    const render = vi.spyOn(filename, 'renderReportFilename').mockReturnValue('');
    const originalConsole = globalThis.console;
    vi.stubGlobal('console', { ...originalConsole, warn: undefined });
    try {
      const background = createReportBackground();
      const url = 'https://www.khs.go.kr/files/report.pdf';
      background.onMessage(
        { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { pageUrl: url, downloadUrl: url, reportTitle: '보고서' } },
        { tab: { id: 3 }, frameId: 0 },
        vi.fn(),
      );
      const decide = vi.fn();
      expect(() => background.decideReportFilename({ url, filename: 'report.pdf', tabId: 3 }, decide)).not.toThrow();
      expect(render).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    } finally {
      render.mockRestore();
      vi.stubGlobal('console', originalConsole);
    }
  });

  it('다운로드 결과 콜백에서 오류가 나더라도 같은 다운로드에 두 번 응답하지 않는다', () => {
    vi.stubGlobal('chrome', { runtime: {} });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const background = createReportBackground();
      const url = 'https://www.khs.go.kr/files/report.pdf';
      background.onMessage(
        { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { pageUrl: url, downloadUrl: url, reportTitle: '보고서' } },
        { tab: { id: 3 }, frameId: 0 },
        vi.fn(),
      );
      const decide = vi.fn(() => {
        throw new Error('callback failed');
      });
      expect(() => background.decideReportFilename({ url, filename: 'report.pdf', tabId: 3 }, decide)).not.toThrow();
      expect(decide).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('filename handler error'),
        expect.objectContaining({ message: 'callback failed' }),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it.each([null, {}])('보고서 메시지 발신 탭이 %j여도 정확히 일치하는 첨부만 처리한다', (sender) => {
    vi.stubGlobal('chrome', { runtime: {} });
    const background = createReportBackground();
    const pageUrl = 'https://www.khs.go.kr/report/1';
    const downloadUrl = 'https://cdn.example.org/files/report.pdf';
    background.onMessage(
      { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { pageUrl, downloadUrl, reportTitle: '왕궁리 보고서' } },
      sender,
      vi.fn(),
    );
    expect(background._state.pendingContexts).toHaveLength(1);
    expect(background._state.pendingContexts[0]).toMatchObject({ tabId: -1, context: { pageUrl, downloadUrl } });
    expect(background._state.tabSources).toEqual({});
    const unrelated = vi.fn();
    background.decideReportFilename(
      { url: 'https://other.example.org/unrelated.pdf', filename: 'unrelated.pdf', tabId: 7 },
      unrelated,
    );
    expect(unrelated).toHaveBeenCalledExactlyOnceWith(undefined);
    const matched = vi.fn();
    background.decideReportFilename({ url: downloadUrl, filename: 'report.pdf', tabId: 7 }, matched);
    expect(matched).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('왕궁리 보고서') }),
    );
  });

  it('같은 첨부의 최신 정보를 사용하고 다른 확장과 학술 논문은 건드리지 않는다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground();
    background._state.reset();
    const pageUrl = 'https://www.khs.go.kr/report/1';
    const downloadUrl = 'https://www.khs.go.kr/files/report.pdf';
    const sender = { tab: { id: 3 }, frameId: 0 };
    const response = vi.fn();
    const context = { source: 'heritage', pageUrl, downloadUrl, reportTitle: '이전 제목', year: '2024' };
    background.onMessage({ type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context }, sender, response);
    background.onMessage(
      { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { ...context, reportTitle: '왕궁리 발굴조사 보고서' } },
      sender,
      response,
    );
    expect(background._state.pendingContexts).toHaveLength(1);
    const decide = vi.fn();
    background.decideReportFilename({ url: downloadUrl, filename: 'report.pdf', tabId: 3 }, decide);
    expect(decide).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filename: expect.stringContaining('왕궁리 발굴조사 보고서'),
        conflictAction: 'uniquify',
      }),
    );
    background.decideReportFilename({ url: 'https://www.riss.kr/paper.pdf' }, decide);
    expect(decide).toHaveBeenLastCalledWith(undefined);
    background.decideReportFilename({ url: downloadUrl, tabId: 3, byExtensionId: 'other-extension' }, decide);
    expect(decide).toHaveBeenLastCalledWith(undefined);
  });

  it.each([false, true])('e-minwon ZIP은 순차 다운로드 시작 여부(%s)에 따라 취소한다', (started) => {
    vi.useFakeTimers();
    const sendMessage = vi.fn((_tab: number, _message: unknown, _options: unknown, done: (value: unknown) => void) =>
      done({ started }),
    );
    const cancel = vi.fn((_id: number, done: () => void) => done());
    const removeFile = vi.fn((_id: number, done: () => void) => done());
    const erase = vi.fn((_query: unknown, done: () => void) => done());
    vi.stubGlobal('chrome', { runtime: {}, tabs: { sendMessage }, downloads: { cancel, removeFile, erase } });
    const background = createReportBackground();
    const decide = vi.fn();
    background.decideReportFilename(
      { id: 17, tabId: 4, url: 'https://e-minwon.go.kr/report.zip', filename: 'report.zip' },
      decide,
    );
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(sendMessage).toHaveBeenCalledOnce();
    vi.runAllTimers();
    if (started) {
      expect(cancel).toHaveBeenCalledExactlyOnceWith(17, expect.any(Function));
      expect(removeFile).toHaveBeenCalled();
      expect(erase).toHaveBeenCalled();
    } else {
      expect(cancel).not.toHaveBeenCalled();
      expect(removeFile).not.toHaveBeenCalled();
      expect(erase).not.toHaveBeenCalled();
    }
  });

  it('보고서 기능이 꺼지거나 사이트가 비활성화되면 파일명을 유지한다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground({ siteDisabled: () => true });
    background._state.reset();
    const url = 'https://www.khs.go.kr/report.pdf';
    background.onMessage(
      {
        type: REPORT_MESSAGES.DOWNLOAD_CONTEXT,
        context: { source: 'heritage', pageUrl: url, downloadUrl: url, reportTitle: '보고서 제목' },
      },
      { tab: { id: 5 } },
      vi.fn(),
    );
    const decide = vi.fn();
    background.decideReportFilename({ url, tabId: 5 }, decide);
    expect(decide).toHaveBeenLastCalledWith(undefined);
    background._state.setSettings({ enabled: false });
    background.decideReportFilename({ url, tabId: 5 }, decide);
    expect(decide).toHaveBeenLastCalledWith(undefined);
  });

  it('다운로드 주소가 없어도 같은 원본 파일의 최신 정보를 반영하고 다른 첨부는 보존한다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground();
    background._state.reset();
    const sender = { tab: { id: 3 }, frameId: 0 };
    const context = {
      source: 'heritage',
      pageUrl: 'https://www.khs.go.kr/report/1',
      originalFilename: 'one.pdf',
      reportTitle: '이전 보고서',
    };
    const send = (value: typeof context) =>
      background.onMessage({ type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: value }, sender, vi.fn());
    send(context);
    send({ ...context, reportTitle: '최신 보고서' });
    send({ ...context, originalFilename: 'two.pdf', reportTitle: '다른 첨부' });
    expect(background._state.pendingContexts).toHaveLength(2);
    expect(background._state.pendingContexts.map((entry) => entry.context.reportTitle)).toEqual([
      '최신 보고서',
      '다른 첨부',
    ]);
  });

  it('대기열 순서가 없는 동일 묶음은 최신 정보로 갱신하되 순서가 있는 첨부와 구분한다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground();
    const sender = { tab: { id: 3 }, frameId: 0 };
    const context = { source: 'eminwon', queueBatchId: 'batch', reportTitle: '처음' };
    const send = (value: Record<string, unknown>) =>
      background.onMessage({ type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: value }, sender, vi.fn());
    send(context);
    send({ ...context, reportTitle: '갱신' });
    send({ ...context, queueOrder: '1', reportTitle: '첫 첨부' });
    expect(background._state.pendingContexts.map((entry) => entry.context.reportTitle)).toEqual(['갱신', '첫 첨부']);
  });

  it('다운로드 정보가 빠진 메시지는 기존 첨부를 변경하지 않는다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground();
    const sender = { tab: { id: 3 }, frameId: 0 };
    background.onMessage(
      { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { source: 'heritage', reportTitle: '기존 보고서' } },
      sender,
      vi.fn(),
    );
    background.onMessage({ type: REPORT_MESSAGES.DOWNLOAD_CONTEXT }, sender, vi.fn());
    expect(background._state.pendingContexts).toHaveLength(1);
    expect(background._state.pendingContexts[0]?.context.reportTitle).toBe('기존 보고서');
  });

  it('사이트 설정 조회가 예외를 던져도 원래 다운로드 이름을 유지하고 한 번만 응답한다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const background = createReportBackground({
      siteDisabled: () => {
        throw new Error('site settings unavailable');
      },
    });
    const url = 'https://www.khs.go.kr/report.pdf';
    background.onMessage(
      { type: REPORT_MESSAGES.DOWNLOAD_CONTEXT, context: { pageUrl: url, downloadUrl: url, reportTitle: '보고서' } },
      { tab: { id: 5 } },
      vi.fn(),
    );
    const decide = vi.fn();
    background.decideReportFilename({ url, tabId: 5 }, decide);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });

  it('같은 페이지에서는 표에서 추출한 정보를 일반 추출 결과보다 우선 보관한다', () => {
    const saved: Record<string, unknown> = {};
    const get = vi.fn((key: string, callback: (value: unknown) => void) => callback({ [key]: saved[key] }));
    const set = vi.fn((items: Record<string, unknown>, callback: () => void) => {
      Object.assign(saved, items);
      callback();
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createReportBackground();
    const sender = { tab: { id: 8 }, frameId: 0 };
    const table = { url: 'https://www.khs.go.kr/report/1', reportTitle: '표 제목', isTableExtract: true };
    const general = { ...table, reportTitle: '일반 제목', isTableExtract: false };
    const submit = (metadata: object) =>
      background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata }, sender, vi.fn());
    submit(table);
    submit(general);
    expect(saved.reportMetadata_8).toEqual(table);
    expect(set).toHaveBeenCalledOnce();
    const otherPage = { ...general, url: 'https://www.khs.go.kr/report/2' };
    submit(otherPage);
    expect(saved.reportMetadata_8).toEqual(otherPage);
    expect(set).toHaveBeenCalledTimes(2);
    const newerTable = { ...otherPage, reportTitle: '새 표 제목', isTableExtract: true };
    submit(newerTable);
    expect(saved.reportMetadata_8).toEqual(newerTable);
    submit({ ...otherPage, reportTitle: '뒤늦은 일반 제목' });
    expect(saved.reportMetadata_8).toEqual(newerTable);
    expect(set).toHaveBeenCalledTimes(3);
    background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED }, sender, vi.fn());
    expect(saved.reportMetadata_8).toEqual(newerTable);
  });

  it('같은 탭의 표와 일반 정보가 동시에 도착해도 표 정보를 우선한다', () => {
    const saved: Record<string, unknown> = {};
    const reads: Array<() => void> = [];
    const session = {
      get: vi.fn((key: string | string[], callback: (value: unknown) => void) => {
        if (typeof key === 'string' && key.startsWith('reportMetadata_'))
          reads.push(() => callback({ [key]: saved[key] }));
        else callback({});
      }),
      set: vi.fn((items: Record<string, unknown>, callback: () => void) => {
        Object.assign(saved, items);
        callback();
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createReportBackground();
    const sender = { tab: { id: 8 }, frameId: 0 };
    const table = { url: 'https://www.khs.go.kr/report/1', reportTitle: '표 제목', isTableExtract: true };
    const send = (metadata: object) =>
      background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata }, sender, vi.fn());
    send(table);
    send({ ...table, reportTitle: '일반 제목', isTableExtract: false });
    expect(reads).toHaveLength(1);
    reads[0]!();
    expect(reads).toHaveLength(2);
    reads[1]!();
    expect(saved.reportMetadata_8).toEqual(table);
  });

  it('저장 완료 콜백이 중복 호출돼도 같은 탭의 후속 서지를 순서대로 저장한다', () => {
    const saved: Record<string, unknown> = {};
    const callbacks: Array<() => void> = [];
    const session = {
      get: vi.fn((key: string | string[], callback: (value: unknown) => void) =>
        callback(typeof key === 'string' ? { [key]: saved[key] } : {}),
      ),
      set: vi.fn((items: Record<string, unknown>, callback: () => void) => {
        Object.assign(saved, items);
        callbacks.push(callback);
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createReportBackground();
    const sender = { tab: { id: 8 }, frameId: 0 };
    const send = (title: string) =>
      background.onMessage(
        {
          type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
          metadata: { url: 'https://www.khs.go.kr/report/1', reportTitle: title, isTableExtract: true },
        },
        sender,
        vi.fn(),
      );
    send('첫 보고서');
    send('둘째 보고서');
    expect(session.set).toHaveBeenCalledTimes(1);
    callbacks[0]!();
    expect(session.set).toHaveBeenCalledTimes(2);
    send('셋째 보고서');
    callbacks[0]!();
    expect(session.set).toHaveBeenCalledTimes(2);
    callbacks[1]!();
    expect(session.set).toHaveBeenCalledTimes(3);
    expect(saved.reportMetadata_8).toMatchObject({ reportTitle: '셋째 보고서' });
    callbacks[2]!();
  });

  it('한 탭의 저장소 조회가 지연돼도 다른 탭의 보고서 정보는 저장한다', () => {
    const saved: Record<string, unknown> = {};
    let finishFirst!: () => void;
    const session = {
      get: vi.fn((key: string | string[], callback: (value: unknown) => void) => {
        if (key === 'reportMetadata_8') finishFirst = () => callback({ [key]: saved[key] });
        else callback(typeof key === 'string' ? { [key]: saved[key] } : {});
      }),
      set: vi.fn((items: Record<string, unknown>, callback: () => void) => {
        Object.assign(saved, items);
        callback();
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createReportBackground();
    const first = { url: 'https://www.khs.go.kr/report/1', reportTitle: '첫 보고서', isTableExtract: true };
    const second = { url: 'https://www.khs.go.kr/report/2', reportTitle: '둘째 보고서', isTableExtract: true };
    background.onMessage(
      { type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: first },
      { tab: { id: 8 } },
      vi.fn(),
    );
    background.onMessage(
      { type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: second },
      { tab: { id: 9 } },
      vi.fn(),
    );
    expect(saved.reportMetadata_8).toBeUndefined();
    expect(saved.reportMetadata_9).toEqual(second);
    finishFirst();
    expect(saved.reportMetadata_8).toEqual(first);
    expect(saved.reportMetadata_9).toEqual(second);
  });

  it('탭 번호가 없거나 유효하지 않은 보고서 정보는 저장하지 않는다', () => {
    const session = { get: vi.fn(), set: vi.fn() };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createReportBackground();
    const message = { type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: { reportTitle: '제목' } };
    for (const id of [undefined, -1, 1.5, NaN]) background.onMessage(message, { tab: { id } }, vi.fn());
    expect(session.get).not.toHaveBeenCalled();
    expect(session.set).not.toHaveBeenCalled();
  });

  it.each(['lastError', 'exception'])('보고서 표 정보 조회가 %s로 실패하면 기존 정보를 덮어쓰지 않는다', (failure) => {
    const runtime: { lastError?: Error } = {};
    const table = { url: 'https://www.khs.go.kr/report/1', reportTitle: '표 제목', isTableExtract: true };
    const saved: Record<string, unknown> = { reportMetadata_8: table };
    let fail = true;
    const session = {
      get: vi.fn((key: string, callback: (value: unknown) => void) => {
        if (fail && failure === 'exception') throw new Error('unavailable');
        if (fail) runtime.lastError = new Error('unavailable');
        callback({ [key]: saved[key] });
        runtime.lastError = undefined;
      }),
      set: vi.fn((items: Record<string, unknown>, callback: () => void) => {
        Object.assign(saved, items);
        callback();
      }),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createReportBackground();
    const message = {
      type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
      metadata: { ...table, reportTitle: '일반 제목', isTableExtract: false },
    };
    background.onMessage(message, { tab: { id: 8 } }, vi.fn());
    expect(session.set).not.toHaveBeenCalled();
    expect(saved.reportMetadata_8).toEqual(table);
    fail = false;
    background.onMessage(message, { tab: { id: 8 } }, vi.fn());
    expect(session.set).not.toHaveBeenCalled();
    expect(saved.reportMetadata_8).toEqual(table);
  });

  it('보고서 정보 저장소 쓰기 예외가 나도 다음 수집을 처리한다', () => {
    const saved: Record<string, unknown> = {};
    const get = vi.fn((key: string, callback: (value: unknown) => void) => callback({ [key]: saved[key] }));
    const set = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('unavailable');
      })
      .mockImplementation((items: Record<string, unknown>, callback: () => void) => {
        Object.assign(saved, items);
        callback();
      });
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createReportBackground();
    const metadata = { url: 'https://www.khs.go.kr/report/1', reportTitle: '보고서 제목', isTableExtract: true };
    const send = () =>
      background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata }, { tab: { id: 8 } }, vi.fn());
    expect(send).not.toThrow();
    expect(saved.reportMetadata_8).toBeUndefined();
    send();
    expect(saved.reportMetadata_8).toEqual(metadata);
  });

  it('설정과 임시 저장소가 응답하지 않아도 다운로드 판단을 끝내고 늦은 복원은 무시한다', () => {
    vi.useFakeTimers();
    let finishSettings: ((items: Record<string, unknown>) => void) | undefined;
    let finishSession: ((items: Record<string, unknown>) => void) | undefined;
    const syncGet = vi.fn((_keys: unknown, callback: (items: Record<string, unknown>) => void) => {
      finishSettings = callback;
    });
    const sessionGet = vi.fn((_keys: unknown, callback: (items: Record<string, unknown>) => void) => {
      finishSession = callback;
    });
    vi.stubGlobal('chrome', {
      runtime: {},
      storage: { sync: { get: syncGet }, session: { get: sessionGet, set: vi.fn() } },
    });
    const background = createReportBackground();
    const decide = vi.fn();
    background.decideReportFilename({ url: 'https://www.khs.go.kr/report.pdf', tabId: 3 }, decide);
    expect(syncGet).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1500);
    expect(sessionGet).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1500);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finishSession?.({
      archReportDownloadState: {
        pendingContexts: [{ tabId: 3, context: { reportTitle: '늦은 정보', capturedAt: Date.now() } }],
      },
    });
    finishSettings?.({});
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
    expect(background._state.pendingContexts).toEqual([]);
  });

  it('최종 시간 제한이 복원 응답보다 먼저 끝나면 늦은 서지로 파일명을 바꾸지 않는다', () => {
    vi.useFakeTimers();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    let finishSession!: (items: Record<string, unknown>) => void;
    const session = {
      get: vi.fn((_key: unknown, callback: (items: Record<string, unknown>) => void) => (finishSession = callback)),
      set: vi.fn(),
    };
    vi.stubGlobal('chrome', {
      runtime: {},
      storage: { sync: { get: (_keys: unknown, callback: (items: object) => void) => callback({}) }, session },
    });
    try {
      const background = createReportBackground();
      const decide = vi.fn();
      background.decideReportFilename({ url: 'https://www.khs.go.kr/report.pdf', tabId: 3 }, decide);
      expect(finishSession).toBeTypeOf('function');
      const watchdog = timers.mock.calls.find(([, delay]) => delay === 3300)?.[0];
      expect(watchdog).toBeTypeOf('function');
      // 저장소 내부 제한보다 최종 제한이 먼저 통지되는 경합을 재현한다.
      (watchdog as () => void)();
      expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
      finishSession({
        archReportDownloadState: {
          pendingContexts: [{ tabId: 3, context: { reportTitle: '늦은 보고서', capturedAt: Date.now() } }],
        },
      });
      vi.runAllTimers();
      expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    } finally {
      timers.mockRestore();
    }
  });

  it('설정 조회가 즉시 실패해도 다운로드 판단을 한 번 완료한다', () => {
    const get = vi.fn(() => {
      throw new Error('storage unavailable');
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { sync: { get } } });
    const background = createReportBackground();
    const decide = vi.fn();

    expect(() =>
      background.decideReportFilename({ url: 'https://www.khs.go.kr/report.pdf', tabId: 3 }, decide),
    ).not.toThrow();
    expect(get).toHaveBeenCalled();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});

it('탭 이동과 종료 시 오래된 보고서 정보만 정리한다', () => {
  let removed: (tabId: number) => void = () => {};
  let updated: (tabId: number, change: { status?: string; url?: string }, tab: { url?: string }) => void = () => {};
  const event = { addListener: vi.fn() };
  const remove = vi.fn((_keys: unknown, callback: () => void) => callback());
  const session = {
    get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
    set: vi.fn((_items: unknown, callback: () => void) => callback()),
    remove,
  };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { sync: { get: session.get }, session, onChanged: event },
    downloads: { onCreated: event, onChanged: event },
    tabs: {
      onRemoved: { addListener: (fn: typeof removed) => (removed = fn) },
      onUpdated: { addListener: (fn: typeof updated) => (updated = fn) },
    },
  });
  const background = createReportBackground();
  background.registerListeners();
  background.rememberTabSource(3, 'heritage', 'https://www.khs.go.kr/report/1', 0);
  updated(3, { status: 'loading' }, {});
  expect(background._state.tabSources['3']).toBeTruthy();
  expect(remove).not.toHaveBeenCalled();
  updated(3, { status: 'complete' }, {});
  expect(background._state.tabSources['3']).toBeUndefined();
  expect(remove).toHaveBeenLastCalledWith(['reportMetadata_3'], expect.any(Function));
  background.rememberTabSource(4, 'heritage', 'https://www.khs.go.kr/report/2', 0);
  updated(4, { url: 'https://example.org/' }, { url: 'https://example.org/' });
  expect(background._state.tabSources['4']).toBeUndefined();
  background.rememberTabSource(5, 'heritage', 'https://www.khs.go.kr/report/3', 0);
  removed(5);
  expect(background._state.tabSources['5']).toBeUndefined();
  expect(remove).toHaveBeenLastCalledWith(['reportMetadata_5'], expect.any(Function));
});

it('보고서 정보 조회 중 탭이 이동하면 이전 응답을 버리고 새 페이지 정보만 저장한다', () => {
  let updated!: (tabId: number, change: { url?: string }, tab: { url?: string }) => void;
  const event = { addListener: vi.fn() };
  const saved: Record<string, unknown> = {};
  const reads: Array<() => void> = [];
  const session = {
    get: vi.fn((key: string | string[], callback: (value: unknown) => void) => {
      if (typeof key === 'string' && key.startsWith('reportMetadata_'))
        reads.push(() => callback({ [key]: saved[key] }));
      else callback({});
    }),
    set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
      Object.assign(saved, items);
      callback?.();
    }),
    remove: vi.fn((keys: string[], callback: () => void) => {
      keys.forEach((key) => delete saved[key]);
      callback();
    }),
  };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { sync: { get: session.get }, session, onChanged: event },
    downloads: { onCreated: event, onChanged: event },
    tabs: {
      onRemoved: event,
      onUpdated: {
        addListener: (fn: typeof updated) => {
          updated = fn;
        },
      },
    },
  });
  const background = createReportBackground();
  background.registerListeners();
  const sender = { tab: { id: 8 }, frameId: 0 };
  const old = { url: 'https://www.khs.go.kr/report/1', reportTitle: '이전 제목', isTableExtract: true };
  const current = { url: 'https://www.khs.go.kr/report/2', reportTitle: '새 제목', isTableExtract: true };
  background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: old }, sender, vi.fn());
  background.onMessage(
    { type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: { ...old, reportTitle: '대기 중인 이전 제목' } },
    sender,
    vi.fn(),
  );
  updated(8, { url: current.url }, { url: current.url });
  background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: current }, sender, vi.fn());
  expect(reads).toHaveLength(1);
  reads[0]!();
  expect(reads).toHaveLength(2);
  expect(saved.reportMetadata_8).toBeUndefined();
  reads[1]!();
  expect(saved.reportMetadata_8).toEqual(current);

  // 이전 정보 삭제가 예외로 끝나도 새 페이지의 저장 대기열은 멈추지 않는다.
  session.remove.mockImplementationOnce(() => {
    throw new Error('storage unavailable');
  });
  const third = { url: 'https://www.khs.go.kr/report/3', reportTitle: '세 번째 제목', isTableExtract: true };
  updated(8, { url: third.url }, { url: third.url });
  background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: third }, sender, vi.fn());
  expect(reads).toHaveLength(3);
  reads[2]!();
  expect(saved.reportMetadata_8).toEqual(third);
});

it('보고서 저장 중 탭이 이동하면 이전 저장을 정리한 뒤 새 페이지 정보를 저장한다', () => {
  let updated!: (tabId: number, change: { url?: string }, tab: { url?: string }) => void;
  const event = { addListener: vi.fn() };
  const saved: Record<string, unknown> = {};
  let finishOld!: () => void;
  let firstWrite = true;
  const session = {
    get: vi.fn((key: string | string[], callback: (value: unknown) => void) =>
      callback(typeof key === 'string' ? { [key]: saved[key] } : {}),
    ),
    set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
      if ('reportMetadata_8' in items && firstWrite) {
        firstWrite = false;
        finishOld = () => {
          Object.assign(saved, items);
          callback?.();
        };
      } else {
        Object.assign(saved, items);
        callback?.();
      }
    }),
    remove: vi.fn((keys: string[], callback: () => void) => {
      keys.forEach((key) => delete saved[key]);
      callback();
    }),
  };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { sync: { get: session.get }, session, onChanged: event },
    downloads: { onCreated: event, onChanged: event },
    tabs: {
      onRemoved: event,
      onUpdated: {
        addListener: (fn: typeof updated) => {
          updated = fn;
        },
      },
    },
  });
  const background = createReportBackground();
  background.registerListeners();
  const sender = { tab: { id: 8 }, frameId: 0 };
  const old = { url: 'https://www.khs.go.kr/report/1', reportTitle: '이전 제목', isTableExtract: true };
  const current = { url: 'https://www.khs.go.kr/report/2', reportTitle: '새 제목', isTableExtract: true };
  background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: old }, sender, vi.fn());
  updated(8, { url: current.url }, { url: current.url });
  background.onMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: current }, sender, vi.fn());
  expect(saved.reportMetadata_8).toBeUndefined();
  finishOld();
  expect(saved.reportMetadata_8).toEqual(current);
});

it.each(['lastError', 'exception'])('보고서 저장소 읽기 %s 실패 시 기존 상태를 보존하고 다시 읽는다', (mode) => {
  let fail = true;
  const runtime: { lastError?: Error } = {};
  const now = Date.now();
  const stored = { tabId: 1, frameId: 0, context: { capturedAt: now, reportTitle: '기존 보고서' } };
  const session = {
    get: vi.fn((_key, callback) => {
      if (fail && mode === 'exception') throw new Error('storage unavailable');
      runtime.lastError = fail ? new Error('storage unavailable') : undefined;
      callback(fail ? {} : { archReportDownloadState: { pendingContexts: [stored] } });
      runtime.lastError = undefined;
    }),
    set: vi.fn((_items, callback) => callback?.()),
  };
  vi.stubGlobal('chrome', { runtime, storage: { session } });
  const background = createReportBackground();
  const reportPage = (id: number) =>
    background.onMessage(
      { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl: `https://www.khs.go.kr/report/${id}` },
      { tab: { id }, frameId: 0 },
      vi.fn(),
    );
  reportPage(3);
  expect(session.set).not.toHaveBeenCalled();
  fail = false;
  reportPage(4);
  expect(session.get).toHaveBeenCalledTimes(2);
  expect(background._state.pendingContexts).toEqual([stored]);
  expect(session.set).toHaveBeenCalledOnce();
});

it('보고서 다운로드 상태 저장이 실패해도 메모리 출처를 유지하고 다음 변경에서 다시 저장한다', () => {
  const saved: Record<string, unknown> = {};
  const session = {
    get: vi.fn((_key: unknown, callback: (value: unknown) => void) => callback({})),
    set: vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('storage unavailable');
      })
      .mockImplementation((items: Record<string, unknown>, callback: () => void) => {
        Object.assign(saved, items);
        callback();
      }),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
  const background = createReportBackground();
  const record = (id: number) =>
    background.onMessage(
      { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl: `https://www.khs.go.kr/report/${id}` },
      { tab: { id }, frameId: 0 },
      vi.fn(),
    );
  expect(() => record(3)).not.toThrow();
  expect(background._state.tabSources['3']?.pageUrl).toBe('https://www.khs.go.kr/report/3');
  record(4);
  expect(session.set).toHaveBeenCalledTimes(2);
  expect(saved.archReportDownloadState).toMatchObject({
    tabSources: {
      '3': { pageUrl: 'https://www.khs.go.kr/report/3' },
      '4': { pageUrl: 'https://www.khs.go.kr/report/4' },
    },
  });
});

it('보고서 상태를 복원하는 동안 저장소가 사라져도 출처를 유지하고 다음 변경에서 저장한다', () => {
  let finish!: (value: unknown) => void;
  const saved: Record<string, unknown> = {};
  const session = {
    get: vi.fn((_key: unknown, callback: (value: unknown) => void) => (finish = callback)),
    set: vi.fn((items: Record<string, unknown>, callback: () => void) => {
      Object.assign(saved, items);
      callback();
    }),
  };
  const storage: { session?: typeof session } = { session };
  vi.stubGlobal('chrome', { runtime: {}, storage });
  const background = createReportBackground();
  const record = (id: number) =>
    background.onMessage(
      { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl: `https://www.khs.go.kr/report/${id}` },
      { tab: { id }, frameId: 0 },
      vi.fn(),
    );
  record(3);
  expect(finish).toBeTypeOf('function');
  delete storage.session;
  expect(() => finish({})).not.toThrow();
  expect(session.set).not.toHaveBeenCalled();
  expect(background._state.tabSources['3']?.pageUrl).toBe('https://www.khs.go.kr/report/3');
  storage.session = session;
  record(4);
  expect(session.set).toHaveBeenCalledOnce();
  expect(saved.archReportDownloadState).toMatchObject({
    tabSources: {
      '3': { pageUrl: 'https://www.khs.go.kr/report/3' },
      '4': { pageUrl: 'https://www.khs.go.kr/report/4' },
    },
  });
});

it('보고서 복원 응답 전에 확장 API가 사라져도 수집된 출처를 유지한다', () => {
  let finish!: (value: unknown) => void;
  const session = {
    get: vi.fn((_key: unknown, callback: (value: unknown) => void) => (finish = callback)),
    set: vi.fn((_items: unknown, callback: () => void) => callback()),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
  const background = createReportBackground();
  background.onMessage(
    { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl: 'https://www.khs.go.kr/report/3' },
    { tab: { id: 3 }, frameId: 0 },
    vi.fn(),
  );
  vi.stubGlobal('chrome', undefined);
  expect(() => finish({})).not.toThrow();
  expect(background._state.tabSources['3']?.pageUrl).toBe('https://www.khs.go.kr/report/3');
  expect(session.set).not.toHaveBeenCalled();
});

it('보고서 복원 콜백 뒤 저장소가 예외를 내도 완료된 복원을 취소하거나 중복 저장하지 않는다', () => {
  const get = vi.fn((_key: unknown, callback: (value: unknown) => void) => {
    callback({});
    throw new Error('late storage exception');
  });
  const saved: Record<string, unknown> = {};
  const set = vi.fn((items: Record<string, unknown>, callback: () => void) => {
    Object.assign(saved, items);
    callback();
  });
  vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
  const background = createReportBackground();
  const page = (id: number) =>
    background.onMessage(
      { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl: `https://www.khs.go.kr/report/${id}` },
      { tab: { id }, frameId: 0 },
      vi.fn(),
    );
  page(3);
  page(4);
  expect(get).toHaveBeenCalledOnce();
  expect(set).toHaveBeenCalledTimes(2);
  expect(saved.archReportDownloadState).toMatchObject({
    tabSources: {
      3: { pageUrl: 'https://www.khs.go.kr/report/3' },
      4: { pageUrl: 'https://www.khs.go.kr/report/4' },
    },
  });
});

it('주소가 없는 프레임 알림은 기존 탭 주소를 지우지 않고 프레임에 빈 주소를 기록한다', () => {
  vi.stubGlobal('chrome', { runtime: {} });
  const background = createReportBackground();
  const send = (pageUrl: string, frameId: number) =>
    background.onMessage(
      { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl },
      { tab: { id: 3 }, frameId },
      vi.fn(),
    );
  send('https://www.khs.go.kr/report/3', 0);
  send('', 1);
  expect(background._state.tabSources['3']).toMatchObject({
    source: 'heritage',
    pageUrl: 'https://www.khs.go.kr/report/3',
    frames: { 1: { source: 'heritage', pageUrl: '' } },
  });
});

it('보고서 복원 시간 초과 후 늦게 온 응답은 무시하고 다음 변경에서 다시 복원한다', () => {
  vi.useFakeTimers();
  let late!: (data: Record<string, unknown>) => void;
  const stored = { tabId: 1, frameId: 0, context: { capturedAt: Date.now(), reportTitle: '기존 보고서' } };
  const session = {
    get: vi
      .fn()
      .mockImplementationOnce((_key, callback) => (late = callback))
      .mockImplementationOnce((_key, callback) => callback({ archReportDownloadState: { pendingContexts: [stored] } })),
    set: vi.fn((_items, callback) => callback?.()),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
  const background = createReportBackground();
  const page = (id: number) =>
    background.onMessage(
      { type: REPORT_MESSAGES.PAGE_READY, source: 'heritage', pageUrl: `https://www.khs.go.kr/report/${id}` },
      { tab: { id }, frameId: 0 },
      vi.fn(),
    );
  page(3);
  vi.advanceTimersByTime(1500);
  expect(session.set).not.toHaveBeenCalled();
  page(4);
  expect(session.get).toHaveBeenCalledTimes(2);
  expect(background._state.pendingContexts).toEqual([stored]);
  expect(session.set).toHaveBeenCalledOnce();
  late({ archReportDownloadState: { pendingContexts: [] } });
  expect(background._state.pendingContexts).toEqual([stored]);
  expect(session.set).toHaveBeenCalledOnce();
});

it('보고서 복원이 진행 중일 때 여러 다운로드는 한 번의 조회 결과를 함께 기다린다', () => {
  vi.useFakeTimers();
  let finish!: (data: Record<string, unknown>) => void;
  const session = {
    get: vi.fn((_key, callback) => (finish = callback)),
    set: vi.fn((_items, callback) => callback?.()),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
  const background = createReportBackground();
  const first = vi.fn();
  const second = vi.fn();
  background.decideReportFilename({ url: 'https://www.khs.go.kr/a.pdf', tabId: 1 }, first);
  background.decideReportFilename({ url: 'https://www.khs.go.kr/b.pdf', tabId: 2 }, second);
  expect(session.get).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  finish({});
  expect(first).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(second).toHaveBeenCalledExactlyOnceWith(undefined);
  vi.runAllTimers();
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
});

it('저장된 보고서 목록이 손상돼 배열이 아니어도 다운로드를 완료한다', () => {
  const get = vi.fn((_key: unknown, callback: (items: object) => void) =>
    callback({ archReportDownloadState: { pendingContexts: 'invalid', tabSources: {} } }),
  );
  vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set: vi.fn() } } });
  const background = createReportBackground();
  const decide = vi.fn();
  background.decideReportFilename({ url: 'https://www.khs.go.kr/report.pdf', tabId: 1 }, decide);
  expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(background._state.pendingContexts).toEqual([]);
});

it('동기화 저장소가 없는 환경에서는 기본 설정으로 시작하고 다운로드를 판단한다', () => {
  const event = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { onChanged: event },
    downloads: { onCreated: event, onChanged: event },
    tabs: { onRemoved: event, onUpdated: event },
  });
  const onEnabledChange = vi.fn();
  const background = createReportBackground({ onEnabledChange });
  expect(() => background.registerListeners()).not.toThrow();
  expect(onEnabledChange).toHaveBeenCalledWith(true);
  const decide = vi.fn();
  background.decideReportFilename({ url: 'https://www.khs.go.kr/report.pdf', tabId: 1 }, decide);
  expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
});

it('저장된 상태를 복원하는 중 닫힌 탭은 되살리지 않고 다른 탭은 유지한다', () => {
  let finishRestore!: (value: unknown) => void;
  let removeTab!: (tabId: number) => void;
  const event = { addListener: vi.fn() };
  const set = vi.fn((_items: unknown, callback: () => void) => callback());
  const session = {
    get: vi.fn((_key: unknown, callback: (value: unknown) => void) => (finishRestore = callback)),
    set,
    remove: vi.fn((_keys: unknown, callback: () => void) => callback()),
  };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: {
      sync: { get: (_keys: unknown, callback: (value: unknown) => void) => callback({}) },
      session,
      onChanged: event,
    },
    downloads: { onCreated: event, onChanged: event },
    tabs: { onRemoved: { addListener: (fn: typeof removeTab) => (removeTab = fn) }, onUpdated: event },
  });
  const background = createReportBackground();
  background.registerListeners();
  removeTab(3);
  expect(set).not.toHaveBeenCalled();
  const at = Date.now();
  finishRestore({
    archReportDownloadState: {
      pendingContexts: [],
      tabSources: {
        3: { source: 'heritage', pageUrl: 'https://www.khs.go.kr/old', frames: {}, capturedAt: at },
        4: { source: 'heritage', pageUrl: 'https://www.khs.go.kr/other', frames: {}, capturedAt: at },
      },
    },
  });
  expect(background._state.tabSources['3']).toBeUndefined();
  expect(background._state.tabSources['4']?.pageUrl).toBe('https://www.khs.go.kr/other');
  expect(set).toHaveBeenCalledOnce();
  expect(set.mock.calls[0]?.[0]).toMatchObject({
    archReportDownloadState: { tabSources: { 4: { pageUrl: 'https://www.khs.go.kr/other' } } },
  });
  expect(
    (set.mock.calls[0]?.[0] as { archReportDownloadState: { tabSources: object } }).archReportDownloadState.tabSources,
  ).not.toHaveProperty('3');
});

it('관련 없는 저장소 변경이나 다운로드 변경은 설정 조회와 다운로드 검색을 일으키지 않는다', () => {
  let changed!: (changes: Record<string, unknown>, area: string) => void;
  let downloadChanged!: (delta: unknown) => void;
  const event = { addListener: vi.fn() };
  const get = vi.fn((_keys: unknown, callback: (items: object) => void) => callback({}));
  const search = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { sync: { get }, onChanged: { addListener: (fn: typeof changed) => (changed = fn) } },
    downloads: {
      onCreated: event,
      onChanged: { addListener: (fn: typeof downloadChanged) => (downloadChanged = fn) },
      search,
    },
    tabs: { onRemoved: event, onUpdated: event },
  });
  const background = createReportBackground();
  background.registerListeners();
  expect(get).toHaveBeenCalledOnce();
  changed({ settings: {} }, 'local');
  changed({ unrelated: {} }, 'sync');
  changed(null as unknown as Record<string, unknown>, 'sync');
  expect(get).toHaveBeenCalledOnce();
  changed({ settings: {} }, 'sync');
  expect(get).toHaveBeenCalledTimes(2);
  downloadChanged(null);
  downloadChanged({ id: 'invalid', filename: {} });
  downloadChanged({ id: 1, paused: {} });
  expect(search).not.toHaveBeenCalled();
});

it('다운로드 조회가 실패하거나 결과가 없으면 ZIP 취소나 삭제를 시도하지 않는다', () => {
  let changed!: (delta: unknown) => void;
  const event = { addListener: vi.fn() };
  const runtime: { onInstalled: typeof event; onStartup: typeof event; lastError?: Error } = {
    onInstalled: event,
    onStartup: event,
  };
  const search = vi
    .fn()
    .mockImplementationOnce((_query, callback) => callback([]))
    .mockImplementationOnce((_query, callback) => callback(undefined))
    .mockImplementationOnce((_query, callback) => {
      runtime.lastError = new Error('download unavailable');
      callback([{ id: 1, url: 'https://www.e-minwon.go.kr/reports.zip' }]);
      runtime.lastError = undefined;
    });
  const cancel = vi.fn();
  const erase = vi.fn();
  const removeFile = vi.fn();
  vi.stubGlobal('chrome', {
    runtime,
    storage: { onChanged: event },
    downloads: {
      onCreated: event,
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
      search,
      cancel,
      erase,
      removeFile,
    },
    tabs: { onRemoved: event, onUpdated: event },
  });
  createReportBackground().registerListeners();
  for (let i = 0; i < 3; i++) changed({ id: 1, state: { current: 'complete' } });
  expect(search).toHaveBeenCalledTimes(3);
  expect(cancel).not.toHaveBeenCalled();
  expect(erase).not.toHaveBeenCalled();
  expect(removeFile).not.toHaveBeenCalled();
});

describe('보고서 다운로드의 출처 확인', () => {
  it('Chrome 런타임을 사용할 수 없으면 이벤트 등록을 건너뛴다', () => {
    vi.stubGlobal('chrome', undefined);
    expect(() => createReportBackground().registerListeners()).not.toThrow();
  });

  it('다른 확장에서 시작한 다운로드와 우리 확장 다운로드를 구분한다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createReportBackground();
    expect(background.isRenamedByOtherExtension({ byExtensionId: 'other' })).toBe(true);
    expect(background.isRenamedByOtherExtension({ byExtensionId: 'our-extension' })).toBe(false);
    expect(background.isRenamedByOtherExtension(null)).toBe(false);
  });

  it('유효한 탭과 프레임만 기억하고 최신 주소로 다운로드 탭을 찾는다', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const background = createReportBackground();
    background._state.reset();
    background.rememberTabSource(-1, 'heritage', 'https://www.khs.go.kr/a', 0);
    background.rememberTabSource(1, '', 'https://www.khs.go.kr/a', 0);
    expect(Object.keys(background._state.tabSources)).toEqual([]);
    background.rememberTabSource(1, 'heritage', 'https://www.khs.go.kr/a', 0);
    vi.setSystemTime(2000);
    background.rememberTabSource(2, 'heritage', 'https://www.khs.go.kr/a', 1);
    expect(background.resolveDownloadTabId(null)).toBe(-1);
    expect(background.resolveDownloadTabId({ tabId: 9 })).toBe(9);
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/a' })).toBe(2);
    expect(background.resolveDownloadTabId({ referrer: 'https://unknown.example/' })).toBe(-1);
  });

  it('손상되거나 만료된 출처와 ZIP 상태만 정리하고 최신 기록은 보존한다', () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    const background = createReportBackground();
    background._state.reset();
    background.rememberTabSource(1, 'heritage', 'https://www.khs.go.kr/recent', 0);
    const sources = background._state.tabSources as Record<string, unknown>;
    sources['2'] = null;
    sources['3'] = { capturedAt: 0 };
    const zip = background._state.zipDownloadStates as Record<string, unknown>;
    zip['1'] = { createdAt: 2_000_000 };
    zip['2'] = null;
    zip['3'] = { createdAt: 0 };
    background.cleanupContexts(2_000_000);
    expect(Object.keys(sources)).toEqual(['1']);
    expect(Object.keys(zip)).toEqual(['1']);
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/recent' })).toBe(1);
  });

  it('손상된 탭 출처가 있어도 다른 정상 출처로 다운로드 탭을 찾는다', () => {
    const background = createReportBackground();
    background._state.reset();
    background.rememberTabSource(5, 'heritage', 'https://www.khs.go.kr/report/1', 0);
    (background._state.tabSources as Record<string, unknown>)['4'] = null;
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/report/1' })).toBe(5);
    expect(background.resolveDownloadTabId({ referrer: 'https://unrelated.example/report/1' })).toBe(-1);
  });

  it('기존 탭 출처에 프레임 목록이 없으면 복구하고 새 프레임을 기록한다', () => {
    const background = createReportBackground();
    background._state.reset();
    (background._state.tabSources as Record<string, unknown>)['5'] = {
      source: 'heritage',
      pageUrl: 'https://www.khs.go.kr/report/1',
      capturedAt: Date.now(),
    };
    background.rememberTabSource(5, 'heritage', 'https://www.khs.go.kr/attachment/1', 2);
    expect(background._state.tabSources['5']?.frames['2']).toMatchObject({
      source: 'heritage',
      pageUrl: 'https://www.khs.go.kr/attachment/1',
    });
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/attachment/1' })).toBe(5);
  });

  it('탭 출처가 없으면 가장 최근에 수집된 보고서의 탭을 찾는다', () => {
    const background = createReportBackground();
    background._state.reset();
    background._state.pendingContexts.push(
      { tabId: 4, context: { pageUrl: 'https://www.khs.go.kr/a', capturedAt: 1000 } },
      { tabId: 5, context: { pageUrl: 'https://www.khs.go.kr/a', capturedAt: 2000 } },
    );
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/a' })).toBe(5);
  });

  it('불완전한 프레임과 대기 기록은 건너뛰고 유효한 출처만 연결한다', () => {
    const background = createReportBackground();
    background._state.reset();
    const sources = background._state.tabSources as Record<string, unknown>;
    sources['4'] = { pageUrl: 'https://www.khs.go.kr/old', frames: { 1: null }, capturedAt: 2 };
    sources['5'] = { pageUrl: 'https://www.khs.go.kr/matched', capturedAt: 0 };
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/matched' })).toBe(5);
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/unknown' })).toBe(-1);

    const pending = background._state.pendingContexts as unknown[];
    pending.push(
      null,
      { tabId: 7 },
      { tabId: -1, context: { pageUrl: 'https://www.khs.go.kr/a', capturedAt: 50 } },
      { tabId: 8, context: { pageUrl: 'https://www.khs.go.kr/a', capturedAt: 0 } },
      { tabId: 9, context: { pageUrl: 'https://www.khs.go.kr/a', capturedAt: 20 } },
      { tabId: 10, context: { pageUrl: 'https://www.khs.go.kr/a', capturedAt: 10 } },
    );
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/a' })).toBe(9);
  });

  it('보고서 프레임 주소가 참조 주소일 때 같은 탭을 찾고 무관한 프레임은 연결하지 않는다', () => {
    const background = createReportBackground();
    background.rememberTabSource(5, 'heritage', 'https://www.khs.go.kr/report/1', 0);
    background.rememberTabSource(5, 'heritage', 'https://www.khs.go.kr/attachment/1', 2);
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/report/1' })).toBe(5);
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/attachment/1' })).toBe(5);
    expect(background.resolveDownloadTabId({ referrer: 'https://www.khs.go.kr/attachment/2' })).toBe(-1);
  });

  it('대상 프레임이 없으면 중계 결과를 즉시 빈 목록으로 돌려준다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'extension' } });
    const background = createReportBackground();
    background._state.reset();
    const reply = vi.fn();
    expect(background.relayEminwonContexts(3, 0, reply)).toBe(false);
    expect(reply).toHaveBeenCalledWith({ contexts: [] });
  });

  it('같은 탭의 e-minwon 프레임만 묻고 잘못된 컨텍스트를 걸러 중계한다', () => {
    const sendMessage = vi.fn(
      (_tab: number, _message: unknown, _options: unknown, callback: (value: unknown) => void) => {
        callback({
          contexts: [
            { reportTitle: '보고서', pageUrl: 'https://www.e-minwon.go.kr/' },
            { nested: { secret: true } },
            null,
          ],
        });
      },
    );
    vi.stubGlobal('chrome', { runtime: { id: 'extension' }, tabs: { sendMessage } });
    const background = createReportBackground();
    background._state.reset();
    background.rememberTabSource(3, 'e-minwon', 'https://www.e-minwon.go.kr/detail', 2);
    background.rememberTabSource(3, 'other', 'https://other.example/', 4);
    background.rememberTabSource(3, 'e-minwon', 'not a url', 5);
    background.rememberTabSource(3, 'e-minwon', 'http://www.e-minwon.go.kr/detail', 6);
    background.rememberTabSource(3, 'e-minwon', 'https://www.e-minwon.go.kr:8443/detail', 7);
    const reply = vi.fn();
    expect(background.relayEminwonContexts(3, 1, reply)).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[2]).toEqual({ frameId: 2 });
    expect(reply).toHaveBeenCalledWith({
      contexts: [{ reportTitle: '보고서', pageUrl: 'https://www.e-minwon.go.kr/' }],
    });
  });

  it('여러 프레임 중 첫 유효 응답만 반환하고 뒤늦은 응답은 무시한다', () => {
    const callbacks = new Map<number, (value: unknown) => void>();
    const sendMessage = vi.fn(
      (_tab: number, _message: unknown, options: { frameId: number }, callback: (value: unknown) => void) => {
        callbacks.set(options.frameId, callback);
      },
    );
    vi.stubGlobal('chrome', { runtime: {}, tabs: { sendMessage } });
    const background = createReportBackground();
    background._state.reset();
    for (const frame of [1, 2, 3]) {
      background.rememberTabSource(4, 'e-minwon', `https://www.e-minwon.go.kr/detail/${frame}`, frame);
    }
    const reply = vi.fn();
    expect(background.relayEminwonContexts(4, 0, reply)).toBe(true);
    callbacks.get(1)!({ contexts: [null, { nested: { secret: true } }] });
    expect(reply).not.toHaveBeenCalled();
    callbacks.get(2)!({ contexts: [{ reportTitle: '발굴 보고서' }] });
    expect(reply).toHaveBeenCalledExactlyOnceWith({ contexts: [{ reportTitle: '발굴 보고서' }] });
    callbacks.get(3)!({ contexts: [{ reportTitle: '다른 보고서' }] });
    expect(reply).toHaveBeenCalledOnce();
  });

  it('중계는 신뢰할 수 있는 다른 프레임만 조회하고 응답을 최대 50건으로 제한한다', () => {
    const contexts = Array.from({ length: 60 }, (_, i) => ({ reportTitle: `보고서 ${i}` }));
    const sendMessage = vi.fn(
      (_tab: number, _message: unknown, _options: unknown, callback: (value: unknown) => void) =>
        callback({ contexts }),
    );
    vi.stubGlobal('chrome', { runtime: {}, tabs: { sendMessage } });
    const background = createReportBackground();
    background.rememberTabSource(4, 'e-minwon', 'https://www.e-minwon.go.kr/requester', 1);
    background.rememberTabSource(4, 'e-minwon', 'https://www.e-minwon.go.kr/detail', 2);
    background.rememberTabSource(4, 'e-minwon', 'http://www.e-minwon.go.kr/insecure', 3);
    background.rememberTabSource(4, 'e-minwon', 'https://www.e-minwon.go.kr:8443/detail', 4);
    const reply = vi.fn();
    expect(background.relayEminwonContexts(4, 1, reply)).toBe(true);
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage.mock.calls[0]?.[2]).toEqual({ frameId: 2 });
    expect(reply).toHaveBeenCalledExactlyOnceWith({ contexts: contexts.slice(0, 50) });
  });

  it('모든 프레임이 잘못된 응답을 보내면 빈 목록으로 한 번만 끝낸다', () => {
    const responses = new Map<number, (value: unknown) => void>();
    const sendMessage = vi.fn(
      (_tab: number, _message: unknown, options: { frameId: number }, callback: (value: unknown) => void) => {
        responses.set(options.frameId, callback);
      },
    );
    vi.stubGlobal('chrome', { runtime: {}, tabs: { sendMessage } });
    const background = createReportBackground();
    for (const frame of [1, 2]) {
      background.rememberTabSource(4, 'e-minwon', `https://www.e-minwon.go.kr/${frame}`, frame);
    }
    const reply = vi.fn();
    background.relayEminwonContexts(4, 0, reply);
    responses.get(1)!({ contexts: 'not an array' });
    expect(reply).not.toHaveBeenCalled();
    responses.get(2)!({ contexts: [null, { nested: { secret: true } }] });
    expect(reply).toHaveBeenCalledExactlyOnceWith({ contexts: [] });
  });

  it('프레임에 메시지를 보내지 못해도 다른 신뢰할 수 있는 프레임의 응답을 사용한다', () => {
    const sendMessage = vi.fn(
      (_tab: number, _message: unknown, options: { frameId: number }, callback: (value: unknown) => void) => {
        if (options.frameId === 1) throw new Error('frame closed');
        callback({ contexts: [{ reportTitle: '복구된 보고서' }] });
      },
    );
    vi.stubGlobal('chrome', { runtime: {}, tabs: { sendMessage } });
    const background = createReportBackground();
    for (const frame of [1, 2]) {
      background.rememberTabSource(4, 'e-minwon', `https://www.e-minwon.go.kr/${frame}`, frame);
    }
    const reply = vi.fn();
    expect(background.relayEminwonContexts(4, 0, reply)).toBe(true);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(reply).toHaveBeenCalledExactlyOnceWith({ contexts: [{ reportTitle: '복구된 보고서' }] });
  });
});

it('확장 설치 시 옛 보고서 사본만 지우고 다른 로컬 설정은 보존한다', () => {
  let installed!: () => void;
  const event = { addListener: vi.fn() };
  const remove = vi.fn((_keys: string[], callback: () => void) => callback());
  const local = {
    get: vi
      .fn()
      .mockImplementationOnce((_keys: unknown, callback: (items: unknown) => void) =>
        callback({ reportMetadata_3: { reportTitle: '이전 사본' }, settings: { enabled: true } }),
      )
      .mockImplementationOnce((_keys: unknown, callback: (items: unknown) => void) => callback(undefined)),
    remove,
  };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: { addListener: (fn: typeof installed) => (installed = fn) }, onStartup: event },
    storage: { local, onChanged: event },
    downloads: { onCreated: event, onChanged: event },
    tabs: { onRemoved: event, onUpdated: event },
  });
  createReportBackground().registerListeners();
  installed();
  installed(); // 조회 결과가 비어 있어도 다른 항목은 지우지 않는다.
  expect(remove).toHaveBeenCalledExactlyOnceWith(['reportMetadata_3'], expect.any(Function));
});

it('확장 설치 시 로컬 저장소를 읽을 수 없어도 기본 설정으로 계속한다', () => {
  let installed!: () => void;
  const event = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: { addListener: (fn: typeof installed) => (installed = fn) }, onStartup: event },
    storage: { onChanged: event },
    downloads: { onCreated: event, onChanged: event },
    tabs: { onRemoved: event, onUpdated: event },
  });
  const background = createReportBackground();
  background.registerListeners();
  expect(installed).not.toThrow();
  const decide = vi.fn();
  background.decideReportFilename({ url: 'https://www.khs.go.kr/report.pdf', tabId: 1 }, decide);
  expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
});

it.each([false, true])('ZIP 상태 변경 시 순차 다운로드 시작 여부(%s)에 따라 원본을 처리한다', async (started) => {
  vi.useFakeTimers();
  let changed!: (delta: unknown) => void;
  const event = { addListener: vi.fn() };
  const cancel = vi.fn((_id: number, callback: () => void) => callback());
  const removeFile = vi.fn((_id: number, callback: () => void) => callback());
  const erase = vi.fn((_query: unknown, callback: () => void) => callback());
  const sendMessage = vi.fn((_tab: number, _message: unknown, _options: unknown, callback: (value: unknown) => void) =>
    callback({ started, reason: started ? undefined : 'no-files' }),
  );
  const item = { id: 17, tabId: 4, url: 'https://e-minwon.go.kr/report.zip', filename: 'report.zip' };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { onChanged: event },
    downloads: {
      onCreated: event,
      onChanged: { addListener: (fn: typeof changed) => (changed = fn) },
      search: vi.fn((_query: unknown, callback: (items: unknown[]) => void) => callback([item])),
      cancel,
      removeFile,
      erase,
    },
    tabs: { onRemoved: event, onUpdated: event, sendMessage },
  });
  createReportBackground().registerListeners();
  changed({ id: 17, state: { current: 'complete' } });
  await vi.runAllTimersAsync();
  expect(sendMessage).toHaveBeenCalledOnce();
  if (started) {
    expect(cancel).toHaveBeenCalledExactlyOnceWith(17, expect.any(Function));
    expect(removeFile).toHaveBeenCalledWith(17, expect.any(Function));
    expect(erase).toHaveBeenCalledWith({ id: 17 }, expect.any(Function));
  } else {
    expect(cancel).not.toHaveBeenCalled();
    expect(removeFile).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();
  }
});
