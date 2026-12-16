import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportLocations } from './report-location';
import { createPaperBackground } from './paper-background';
import { PAPER_MESSAGES } from '../messaging/messages';
import { DEFAULT_SETTINGS } from '../config/settings';
import * as crossref from '../extract/standard/crossref';
import * as filename from '../format/filename';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('논문 백그라운드의 서지와 다운로드 검증', () => {
  it('RISS 뷰어 보강 대기는 현재 시각을 기준으로 최근 검색 결과에만 적용한다', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const background = createPaperBackground();
    const entry = {
      tabId: 7,
      frameId: 0,
      context: {
        pageUrl: 'https://www.riss.kr/search/Search.do?query=archaeology',
        capturedAt: Date.now() - 4999,
        source: 'RISS',
        metadata: { titleMain: '백제 토기 연구' },
      },
    };
    const download = { url: 'https://www.riss.kr/file.pdf', referrer: 'https://www.riss.kr/viewer' };
    expect(background.shouldWaitForRissEnrichment(entry, download)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(background.shouldWaitForRissEnrichment(entry, download)).toBe(false);
    entry.context.capturedAt = Date.now() + 1;
    expect(background.shouldWaitForRissEnrichment(entry, download)).toBe(false);
  });

  it('Chrome 런타임이 없으면 리스너 등록을 안전하게 건너뛴다', () => {
    vi.stubGlobal('chrome', undefined);
    const background = createPaperBackground();
    expect(() => background.registerListeners()).not.toThrow();
    expect(background._state.pendingContexts).toEqual([]);
  });

  it('자동 변경 상태를 Chrome 툴바에 반영하고 일부 기능이 없어도 오류 없이 처리한다', () => {
    const action = { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setTitle: vi.fn() };
    vi.stubGlobal('chrome', { action });
    const background = createPaperBackground();
    background.updateActionState({ enabled: false });
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: 'OFF' });
    expect(action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#5f6368' });
    expect(action.setTitle).toHaveBeenCalledWith({ title: expect.any(String) });
    background.updateActionState({ enabled: true });
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    vi.stubGlobal('chrome', { action: {} });
    expect(() => background.updateActionState({ enabled: false })).not.toThrow();
  });

  it('상태 표시를 별도 관리자에게 맡기면 Chrome 툴바를 직접 변경하지 않는다', () => {
    const setBadgeText = vi.fn();
    const onEnabledChange = vi.fn();
    vi.stubGlobal('chrome', { action: { setBadgeText } });
    const background = createPaperBackground({ onEnabledChange });
    background.updateActionState({ enabled: false });
    background.updateActionState();
    expect(onEnabledChange.mock.calls).toEqual([[false], [true]]);
    expect(setBadgeText).not.toHaveBeenCalled();
  });

  it('제목과 저자가 없거나 지나치게 긴 저자 목록은 사용하지 않는다', () => {
    const background = createPaperBackground();
    expect(background.hasContextMetadata(null)).toBe(false);
    expect(background.hasContextMetadata({ capturedAt: 1, metadata: { year: '2024' } })).toBe(false);
    expect(
      background.hasContextMetadata({
        capturedAt: 1,
        metadata: { titleMain: '논문', authors: Array(81).fill('저자') },
      }),
    ).toBe(false);
    expect(
      background.hasContextMetadata({
        capturedAt: 1,
        metadata: { titleMain: '논문', authors: Array(50).fill('홍길동'.repeat(6)) },
      }),
    ).toBe(false);
    expect(
      background.hasContextMetadata({ capturedAt: 1, metadata: { titleMain: '논문', authors: ['홍길동', '김영희'] } }),
    ).toBe(true);
  });

  it('학술지·발행기관·첫 쪽 중 하나라도 있으면 서지로 인정하고 기관명이 섞인 저자 오염은 거른다', () => {
    const background = createPaperBackground();
    for (const metadata of [{ journalName: '고고학보' }, { publisher: '한국학회' }, { pageFirst: '12' }]) {
      expect(background.hasContextMetadata({ capturedAt: 1, metadata })).toBe(true);
    }
    expect(
      background.hasContextMetadata({
        capturedAt: 1,
        metadata: { titleMain: '논문', authors: ['한국박물관', '문화재연구원'] },
      }),
    ).toBe(false);
    expect(
      background.hasContextMetadata({
        capturedAt: 1,
        metadata: { titleMain: '논문', authors: [null, '한국박물관', '문화재연구원'] as unknown as string[] },
      }),
    ).toBe(false);
  });

  it('다른 확장과 보고서의 다운로드, 확장이 직접 시작한 내보내기는 건너뛴다', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'our-extension' } });
    const background = createPaperBackground();
    expect(background.isBlacklistedDownload(null)).toBe(false);
    expect(background.isPotentialPaperDownload(null)).toBe(false);
    expect(background.isPotentialPaperDownload({})).toBe(false);
    expect(background.isBlacklistedDownload({ byExtensionName: '국가유산 보고서 파일명 정리' })).toBe(true);
    expect(
      background.isPotentialPaperDownload({ url: 'https://www.riss.kr/paper.pdf', byExtensionId: 'our-extension' }),
    ).toBe(false);
    expect(background.isPotentialPaperDownload({ url: 'https://www.riss.kr/paper.pdf' })).toBe(true);
    expect(
      background.isPotentialPaperDownload({ url: 'https://www.riss.kr/citation.ris', filename: 'citation.ris' }),
    ).toBe(false);
  });

  it('Crossref는 빈 서지만 채우고 기존 제목과 저자를 유지한다', () => {
    const background = createPaperBackground();
    const metadata = { titleMain: '원래 제목', authors: ['홍길동'], crossrefFields: ['year'] };
    const changed = background.mergeCrossrefIntoMetadata(metadata, {
      titleMain: '다른 제목',
      authors: ['다른 저자'],
      year: '2024',
      journalName: '고고학보',
    });
    expect(changed).toBe(true);
    expect(metadata).toEqual({
      titleMain: '원래 제목',
      authors: ['홍길동'],
      year: '2024',
      journalName: '고고학보',
      crossrefFields: ['year', 'journalName'],
    });
    expect(background.mergeCrossrefIntoMetadata(metadata, { titleMain: '또 다른 제목' })).toBe(false);
    expect(background.mergeCrossrefIntoMetadata(metadata, null)).toBe(false);
    expect(metadata).toMatchObject({ titleMain: '원래 제목', authors: ['홍길동'], year: '2024' });
  });

  it('Crossref 보강은 DOI만 전송하고 기존 서지를 덮지 않으며 중복 요청을 막는다', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            message: { title: ['영문 제목'], 'container-title': ['고고학보'], issued: { 'date-parts': [[2024]] } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    background._state.setSettings({ useCrossref: true });
    const metadata = { titleMain: '원래 제목', authors: ['기존 저자'], doi: '10.1234/example' };
    const entry = { context: { pageUrl: 'https://www.riss.kr/detail', capturedAt: Date.now(), metadata } };
    background.enrichContextWithCrossref(entry);
    background.enrichContextWithCrossref(entry);
    await vi.waitFor(() =>
      expect(metadata).toMatchObject({ titleMain: '원래 제목', journalName: '고고학보', year: '2024' }),
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      'https://api.crossref.org/works/10.1234%2Fexample',
      expect.objectContaining({ credentials: 'omit' }),
    );
    expect(metadata.authors).toEqual(['기존 저자']);
  });

  it('완전한 서지는 Crossref에 보내지 않고 실패한 응답도 기존 서지를 바꾸지 않는다', async () => {
    const fetch = vi.fn(async () => new Response('unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    background._state.setSettings({ useCrossref: true });
    const complete = {
      titleMain: '제목',
      authors: ['저자'],
      year: '2024',
      journalName: '학술지',
      volume: '12',
      pageFirst: '1',
      doi: '10.1234/complete',
    };
    background.enrichContextWithCrossref({ context: { capturedAt: Date.now(), metadata: complete } });
    expect(fetch).not.toHaveBeenCalled();
    const incomplete = { titleMain: '제목', authors: ['저자'], doi: '10.1234/incomplete' };
    background.enrichContextWithCrossref({ context: { capturedAt: Date.now(), metadata: incomplete } });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(incomplete).toEqual({ titleMain: '제목', authors: ['저자'], doi: '10.1234/incomplete' });
  });

  it('Crossref 응답을 처리하다 예외가 나도 기존 서지를 유지한다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"message":{}}', { status: 200 })),
    );
    vi.stubGlobal('chrome', {});
    const parse = vi.spyOn(crossref, 'parseCrossrefWork').mockImplementation(() => {
      throw new Error('invalid response');
    });
    try {
      const background = createPaperBackground();
      background._state.setSettings({ useCrossref: true });
      const metadata = { titleMain: '원래 제목', authors: ['기존 저자'], doi: '10.1234/parse-error' };
      background.enrichContextWithCrossref({ context: { capturedAt: Date.now(), metadata } });
      await vi.waitFor(() => expect(parse).toHaveBeenCalledOnce());
      await Promise.resolve();
      expect(metadata).toEqual({ titleMain: '원래 제목', authors: ['기존 저자'], doi: '10.1234/parse-error' });
    } finally {
      parse.mockRestore();
    }
  });

  it('같은 DOI는 10분 뒤 다시 조회하고 조회 기록은 크기 상한을 둔다', () => {
    const background = createPaperBackground();
    expect(background.shouldQueryCrossref('10.1234/example', 1000)).toBe(true);
    expect(background.shouldQueryCrossref('10.1234/example', 600999)).toBe(false);
    expect(background.shouldQueryCrossref('10.1234/example', 601000)).toBe(true);
    for (let i = 0; i < 101; i++) expect(background.shouldQueryCrossref(`10.1234/${i}`, 601000)).toBe(true);
    expect(background.shouldQueryCrossref('10.1234/example', 601001)).toBe(true);
  });

  it('진단 기록은 사용자가 켰을 때만 남기고 긴 값을 잘라 보관한다', () => {
    const background = createPaperBackground();
    background._state.reset();
    expect(background.recordDownloadDiagnostic({ status: 'skipped', downloadItem: { filename: 'a.pdf' } })).toBeNull();
    background._state.setDiagnosticsEnabled(true);
    const result = background.recordDownloadDiagnostic({
      status: 'renamed',
      reason: 'matched',
      downloadItem: { url: 'https://example.org/' + 'a'.repeat(300), filename: 'a'.repeat(200) + '.pdf' },
      suggestedFilename: 'b'.repeat(300),
    });
    expect(result?.download.url).toHaveLength(240);
    expect(result?.download.filename).toHaveLength(180);
    expect(result?.suggestedFilename).toHaveLength(220);
    expect(background._state.recentDiagnostics).toHaveLength(1);
    const done = vi.fn();
    background.clearDownloadDiagnostics(done);
    expect(done).toHaveBeenCalledOnce();
    expect(background._state.recentDiagnostics).toEqual([]);
  });

  it('저자가 없는 논문도 다운로드 진단을 남기고 콜백 없이 기록을 지울 수 있다', () => {
    const local = { set: vi.fn((_items: unknown, callback?: () => void) => callback?.()) };
    vi.stubGlobal('chrome', { runtime: {}, storage: { local } });
    const background = createPaperBackground();
    background._state.setDiagnosticsEnabled(true);
    const diagnostic = background.recordDownloadDiagnostic({
      status: 'renamed',
      entry: {
        tabId: 7,
        frameId: 0,
        context: {
          capturedAt: Date.now(),
          pageUrl: 'https://www.riss.kr/detail',
          metadata: { titleMain: '논문 제목' },
        },
      },
    });
    expect(diagnostic?.context).toMatchObject({ metadata: { titleMain: '논문 제목', authors: [] } });
    expect(() => background.clearDownloadDiagnostics()).not.toThrow();
    expect(background._state.recentDiagnostics).toEqual([]);
    expect(local.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ paperRenameDownloadDiagnostics: [] }),
      expect.any(Function),
    );
  });

  it('진단에서 상세 주소에 번호가 없으면 원문과 참조 주소의 논문 번호를 기록한다', () => {
    const background = createPaperBackground();
    background._state.setDiagnosticsEnabled(true);
    const diagnostic = background.recordDownloadDiagnostic({
      status: '',
      downloadItem: { url: 'https://www.riss.kr/file.pdf', referrer: 'https://www.riss.kr/detail?control_no=A123' },
      entry: {
        tabId: 7,
        frameId: 0,
        context: {
          capturedAt: Date.now(),
          pageUrl: 'https://www.riss.kr/detail',
          downloadUrl: 'https://www.riss.kr/file?control_no=A123',
          metadata: { titleMain: '논문 제목' },
        },
      },
    });
    expect(diagnostic).toMatchObject({
      status: 'unknown',
      itemId: 'control_no:A123',
      context: { contextId: 'control_no:A123' },
    });
  });

  it('다운로드 주소가 아직 없는 진단은 빈 식별자로 기록한다', () => {
    const background = createPaperBackground();
    background._state.setDiagnosticsEnabled(true);
    const diagnostic = background.recordDownloadDiagnostic({ status: 'skipped', downloadItem: {} });
    expect(diagnostic).toMatchObject({ status: 'skipped', itemId: '', download: { url: '', referrer: '' } });
  });

  it('수집 시각이 빠진 논문은 현재 시각으로 기록해 다운로드에 사용할 수 있다', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T00:00:00Z'));
    const background = createPaperBackground();
    background.rememberContext(
      { capturedAt: 0, pageUrl: 'https://www.riss.kr/detail', metadata: { titleMain: '백제 토기 연구' } },
      { tab: { id: 7 } },
    );
    expect(background._state.pendingContexts[0]?.context.capturedAt).toBe(Date.now());
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('백제 토기 연구') }),
    );
  });

  it('RISS 문맥에 페이지 주소가 빠져도 같은 탭의 유효한 논문 정보를 처리한다', () => {
    vi.useFakeTimers();
    const background = createPaperBackground();
    background.rememberContext(
      { capturedAt: Date.now(), scholarly: true, source: 'RISS', metadata: { titleMain: '주소 없는 논문' } },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('주소 없는 논문') }),
    );
  });

  it.each([undefined, {}, { paperRenameDownloadDiagnostics: 'corrupted' }])(
    '저장된 진단 기록이 불완전해도 현재 메모리 기록을 유지한다: %j',
    (stored) => {
      const local = {
        get: vi.fn((_key: unknown, callback: (value: unknown) => void) => callback(stored)),
        set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
      };
      vi.stubGlobal('chrome', { runtime: {}, storage: { local } });
      const background = createPaperBackground();
      background._state.setDiagnosticsEnabled(true);
      background.recordDownloadDiagnostic({ status: 'skipped', reason: 'not-academic' });
      const read = vi.fn();
      background.loadDiagnostics(read);
      expect(read).toHaveBeenCalledWith([expect.objectContaining({ status: 'skipped', reason: 'not-academic' })]);
    },
  );

  it('진단 저장소가 없어도 기록을 읽고 지우며, 끄면 메모리 기록을 비운다', () => {
    vi.stubGlobal('chrome', { runtime: {} });
    const background = createPaperBackground();
    background._state.setDiagnosticsEnabled(true);
    background.recordDownloadDiagnostic({ status: 'skipped', downloadItem: { filename: 'paper.pdf' } });
    const read = vi.fn();
    background.loadDiagnostics(read);
    expect(read).toHaveBeenCalledWith([expect.objectContaining({ status: 'skipped' })]);
    const reply = vi.fn();
    background.onMessage({ type: PAPER_MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED, enabled: false }, {}, reply);
    expect(reply).toHaveBeenCalledWith({ success: true, enabled: false });
    background.loadDiagnostics(read);
    expect(read).toHaveBeenLastCalledWith([]);
    expect(background._state.recentDiagnostics).toEqual([]);
    expect(() => background.loadDiagnostics()).not.toThrow();
    expect(() => background.clearDownloadDiagnostics()).not.toThrow();
  });
});

describe('논문 백그라운드 메시지', () => {
  it.each([null, undefined, {}, { type: 'unrelated-message' }])(
    '논문과 무관한 메시지 %j는 응답하거나 저장 상태를 바꾸지 않는다',
    (message) => {
      vi.stubGlobal('chrome', { runtime: {} });
      const background = createPaperBackground();
      background.rememberContext(
        { pageUrl: 'https://www.riss.kr/detail/1', capturedAt: Date.now(), metadata: { titleMain: '기존 논문' } },
        { tab: { id: 7 } },
      );
      const before = structuredClone(background._state.pendingContexts);
      const reply = vi.fn();
      expect(background.onMessage(message, null, reply)).toBe(false);
      expect(reply).not.toHaveBeenCalled();
      expect(background._state.pendingContexts).toEqual(before);
    },
  );

  it('AI 추정을 논문별로 보관하고 제공자와 함께 다시 읽는다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const response = vi.fn();
    const target = { pageUrl: 'https://example.org/paper/123' };
    expect(background.onMessage({ type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target }, null, response)).toBe(true);
    expect(response).toHaveBeenLastCalledWith({ success: true, fields: {} });
    expect(
      background.onMessage(
        { type: PAPER_MESSAGES.SET_LLM_ESTIMATE, target, fields: { titleMain: '추정 제목' }, provider: 'builtin' },
        null,
        response,
      ),
    ).toBe(true);
    expect(response).toHaveBeenLastCalledWith({ success: true, paperKey: 'url:https://example.org/paper/123' });
    background.onMessage({ type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target }, null, response);
    expect(response).toHaveBeenLastCalledWith({
      success: true,
      fields: { titleMain: '추정 제목' },
      provider: 'builtin',
    });
    background.onMessage(
      { type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target: { pageUrl: 'https://example.org/other' } },
      null,
      response,
    );
    expect(response).toHaveBeenLastCalledWith({ success: true, fields: {} });
  });

  it('잘못된 대상과 서지는 저장하지 않고 실패를 응답한다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const response = vi.fn();
    expect(background.onMessage({ type: PAPER_MESSAGES.GET_LLM_ESTIMATE }, null, response)).toBe(false);
    expect(response).toHaveBeenLastCalledWith({ success: false });
    expect(background.onMessage({ type: PAPER_MESSAGES.SET_LLM_ESTIMATE }, null, response)).toBe(false);
    expect(response).toHaveBeenLastCalledWith({ success: false });
    expect(background.onMessage({ type: PAPER_MESSAGES.SET_USER_EDITS, edits: null }, null, response)).toBe(false);
    expect(response).toHaveBeenLastCalledWith({ success: false });
    background.onMessage({ type: PAPER_MESSAGES.SET_USER_EDITS, edits: { titleMain: '제목' } }, null, response);
    expect(response).toHaveBeenLastCalledWith({ success: false });
    const done = vi.fn();
    background.saveLlmEstimate('invalid', { titleMain: '제목' }, done);
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('자동 추정 결과는 완료 콜백이 없어도 저장하고 잘못된 결과는 무시한다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const key = 'url:https://example.org/paper';
    expect(() => background.saveLlmEstimate(key, { titleMain: '자동 추정 제목' })).not.toThrow();
    const found = vi.fn();
    background.hasLlmEstimate(key, found);
    expect(found).toHaveBeenCalledExactlyOnceWith(true);
    expect(() => background.saveLlmEstimate('invalid', { titleMain: '잘못된 대상' })).not.toThrow();
  });

  it('동시에 요청한 추정 조회는 저장소를 한 번 읽고 각각 응답한다', () => {
    let finish: ((value: unknown) => void) | undefined;
    const get = vi.fn((_keys: unknown, callback: (value: unknown) => void) => {
      finish = callback;
    });
    const set = vi.fn();
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createPaperBackground();
    const first = vi.fn();
    const second = vi.fn();
    background.hasLlmEstimate('url:https://example.org/one', first);
    background.hasLlmEstimate('url:https://example.org/two', second);
    expect(get).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    finish?.({
      paperRenameLlmEstimates: {
        'url:https://example.org/one': { fields: { titleMain: '제목' }, at: Date.now() },
      },
    });
    expect(first).toHaveBeenCalledExactlyOnceWith(true);
    expect(second).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('추정 저장소 응답 전에 런타임이 사라져도 읽은 추정값을 그대로 돌려준다', () => {
    let finish!: (value: unknown) => void;
    const get = vi.fn((_keys: unknown, callback: (value: unknown) => void) => (finish = callback));
    const set = vi.fn();
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createPaperBackground();
    const reply = vi.fn();
    background.onMessage(
      { type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target: { pageUrl: 'https://example.org/paper' } },
      null,
      reply,
    );
    expect(reply).not.toHaveBeenCalled();
    vi.stubGlobal('chrome', undefined);
    expect(() =>
      finish({
        paperRenameLlmEstimates: {
          'url:https://example.org/paper': {
            fields: { titleMain: '보존된 추정' },
            provider: 'builtin',
            at: Date.now(),
          },
        },
      }),
    ).not.toThrow();
    expect(reply).toHaveBeenCalledExactlyOnceWith({
      success: true,
      fields: { titleMain: '보존된 추정' },
      provider: 'builtin',
    });
    expect(set).not.toHaveBeenCalled();
  });

  it('수정·추정 저장소가 빈 응답을 반환해도 새 추정을 저장하고 조회한다', () => {
    const get = vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback(undefined));
    const set = vi.fn((_items: unknown, callback: () => void) => callback());
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createPaperBackground();
    const key = 'url:https://example.org/paper';
    const saved = vi.fn();
    background.saveLlmEstimate(key, { titleMain: '새 추정 제목' }, saved, 'builtin');
    expect(saved).toHaveBeenCalledExactlyOnceWith(true);
    expect(set).toHaveBeenCalledOnce();
    const found = vi.fn();
    background.hasLlmEstimate(key, found);
    expect(found).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('저장소 읽기 오류는 저장을 막고 다음 요청에서 다시 읽는다', () => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    const saved = {
      paperRenameLlmEstimates: {
        'url:https://example.org/old': { fields: { titleMain: '기존 추정' }, at: Date.now() },
      },
      paperRenameUserEdits: {
        'url:https://example.org/old': { fields: { titleMain: '기존 수정' }, at: Date.now() },
      },
    };
    const get = vi.fn((_keys: unknown, callback: (value: unknown) => void) => {
      if (get.mock.calls.length === 1) {
        runtime.lastError = { message: 'read failed' };
        callback(undefined);
        runtime.lastError = undefined;
      } else callback(saved);
    });
    const set = vi.fn((_items: unknown, callback: () => void) => callback());
    vi.stubGlobal('chrome', { runtime, storage: { session: { get, set } } });
    const background = createPaperBackground();
    const done = vi.fn();
    background.saveLlmEstimate('url:https://example.org/paper', { titleMain: '제목' }, done, 'external');
    expect(get).toHaveBeenCalledOnce();
    expect(set).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
    background.saveLlmEstimate('url:https://example.org/paper', { titleMain: '제목' }, done, 'external');
    expect(get).toHaveBeenCalledTimes(2);
    expect(done).toHaveBeenLastCalledWith(true);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ paperRenameLlmEstimates: expect.objectContaining(saved.paperRenameLlmEstimates) }),
      expect.any(Function),
    );
  });

  it('AI 추정 조회가 실패하면 빈 결과로 위장하지 않고 복구 뒤 저장된 값을 돌려준다', () => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    let fail = true;
    const session = {
      get: vi.fn((_keys: unknown, callback: (items: unknown) => void) => {
        if (fail) {
          runtime.lastError = { message: 'read failed' };
          callback(undefined);
          runtime.lastError = undefined;
        } else {
          callback({
            paperRenameLlmEstimates: {
              'url:https://example.org/paper': {
                fields: { titleMain: '기존 추정' },
                provider: 'builtin',
                at: Date.now(),
              },
            },
          });
        }
      }),
      set: vi.fn(),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createPaperBackground();
    const response = vi.fn();
    const message = { type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target: { pageUrl: 'https://example.org/paper' } };
    background.onMessage(message, null, response);
    expect(response).toHaveBeenLastCalledWith({ success: false });
    fail = false;
    background.onMessage(message, null, response);
    expect(response).toHaveBeenLastCalledWith({
      success: true,
      fields: { titleMain: '기존 추정' },
      provider: 'builtin',
    });
    expect(session.set).not.toHaveBeenCalled();
  });

  it('저장소 쓰기 오류는 추정 저장 실패로 돌려준다', () => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    const get = vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({}));
    const set = vi.fn((_items: unknown, callback: () => void) => {
      runtime.lastError = { message: 'write failed' };
      callback();
      runtime.lastError = undefined;
    });
    vi.stubGlobal('chrome', { runtime, storage: { session: { get, set } } });
    const done = vi.fn();
    createPaperBackground().saveLlmEstimate('url:https://example.org/paper', { titleMain: '제목' }, done);
    expect(set).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each(['estimate', 'edit'])('저장소가 완료 콜백을 중복 호출해도 %s 저장 응답은 한 번만 보낸다', (kind) => {
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((_items: unknown, callback: () => void) => {
        callback();
        callback();
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    const done = vi.fn();
    const target = { pageUrl: 'https://example.org/paper' };
    if (kind === 'estimate') {
      background.saveLlmEstimate('url:https://example.org/paper', { titleMain: '제목' }, done);
      expect(done).toHaveBeenCalledExactlyOnceWith(true);
    } else {
      background.onMessage({ type: PAPER_MESSAGES.SET_USER_EDITS, target, edits: { year: '2024' } }, null, done);
      expect(done).toHaveBeenCalledExactlyOnceWith({ success: true, paperKey: 'url:https://example.org/paper' });
    }
    const next = vi.fn();
    background.saveLlmEstimate('url:https://example.org/next', { titleMain: '다음 제목' }, next);
    expect(next).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('추정 저장에서 동기 예외가 나면 저장 실패를 알리고 성공하지 않은 값을 메모리에 남기지 않는다', () => {
    const get = vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({}));
    const set = vi.fn(() => {
      throw new Error('write failed');
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createPaperBackground();
    const result = vi.fn();
    background.saveLlmEstimate('url:https://example.org/paper', { titleMain: '저장 실패 제목' }, result);
    expect(result).toHaveBeenCalledExactlyOnceWith(false);
    const has = vi.fn();
    background.hasLlmEstimate('url:https://example.org/paper', has);
    expect(has).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([true, false])('추정 저장이 끝난 뒤에만 확정된 값을 조회한다 (성공: %s)', (success) => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    let finish!: () => void;
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((_items: unknown, callback: () => void) => {
        finish = callback;
      }),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createPaperBackground();
    const saved = vi.fn();
    const found = vi.fn();
    const response = vi.fn();
    const target = { pageUrl: 'https://example.org/paper' };
    background.saveLlmEstimate('url:https://example.org/paper', { titleMain: '추정 제목' }, saved, 'builtin');
    background.hasLlmEstimate('url:https://example.org/paper', found);
    background.onMessage({ type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target }, null, response);
    expect(found).not.toHaveBeenCalled();
    expect(response).not.toHaveBeenCalled();
    if (!success) runtime.lastError = { message: 'write failed' };
    finish();
    runtime.lastError = undefined;
    expect(saved).toHaveBeenCalledWith(success);
    expect(found).toHaveBeenCalledWith(success);
    expect(response).toHaveBeenCalledWith(
      success
        ? { success: true, fields: { titleMain: '추정 제목' }, provider: 'builtin' }
        : { success: true, fields: {} },
    );
  });

  it('서로 다른 논문의 수정 저장이 겹치면 앞선 저장이 끝난 다음 두 값을 함께 저장한다', () => {
    const writes: Array<{ items: Record<string, unknown>; finish: () => void }> = [];
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((items: Record<string, unknown>, callback: () => void) => writes.push({ items, finish: callback })),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    const first = vi.fn();
    const second = vi.fn();
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/one' }, edits: { year: '2023' } },
      null,
      first,
    );
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/two' }, edits: { year: '2024' } },
      null,
      second,
    );
    expect(writes).toHaveLength(1);
    expect(second).not.toHaveBeenCalled();
    writes[0]!.finish();
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(writes).toHaveLength(2);
    expect(writes[1]!.items.paperRenameUserEdits).toMatchObject({
      'url:https://example.org/one': { fields: { year: '2023' } },
      'url:https://example.org/two': { fields: { year: '2024' } },
    });
    writes[1]!.finish();
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it('수정값 저장 중 열린 팝업은 저장이 끝난 뒤 그 값을 읽는다', () => {
    let finish!: () => void;
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
        if ('paperRenameUserEdits' in items) finish = callback!;
        else callback?.();
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '원래 제목', authors: ['저자'], doi: '10.1234/example' },
      },
      { tab: { id: 7 } },
    );
    const saved = vi.fn();
    const response = vi.fn();
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { paperKey: 'doi:10.1234/example' }, edits: { year: '2024' } },
      null,
      saved,
    );
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 7 }, null, response);
    expect(response).not.toHaveBeenCalled();
    finish();
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(response).toHaveBeenCalledWith(expect.objectContaining({ success: true, edits: { year: '2024' } }));
  });

  it('수정값 저장 중 다운로드가 시작되면 저장 완료 후 고친 값을 파일명에 반영한다', () => {
    let finish!: () => void;
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
        if ('paperRenameUserEdits' in items) finish = callback!;
        else callback?.();
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '원래 제목', authors: ['저자'], doi: '10.1234/example' },
      },
      { tab: { id: 7 } },
    );
    background.onMessage(
      {
        type: PAPER_MESSAGES.SET_USER_EDITS,
        target: { paperKey: 'doi:10.1234/example' },
        edits: { titleMain: '고친 제목' },
      },
      null,
      vi.fn(),
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).not.toHaveBeenCalled();
    finish();
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('고친 제목') }),
    );
  });

  it('다운로드 대기 중 수정 저장이 실패하면 실패한 제목 대신 기존 제목을 사용한다', () => {
    let finish!: () => void;
    const runtime = { lastError: undefined as { message: string } | undefined };
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
        if ('paperRenameUserEdits' in items) finish = callback!;
        else callback?.();
      }),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '원래 제목', authors: ['저자'], doi: '10.1234/example' },
      },
      { tab: { id: 7 } },
    );
    const saved = vi.fn();
    background.onMessage(
      {
        type: PAPER_MESSAGES.SET_USER_EDITS,
        target: { paperKey: 'doi:10.1234/example' },
        edits: { titleMain: '저장 실패 제목' },
      },
      null,
      saved,
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).not.toHaveBeenCalled();
    runtime.lastError = { message: 'write failed' };
    finish();
    runtime.lastError = undefined;
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('원래 제목') }),
    );
  });

  it('수정 저장이 다운로드 시간 제한보다 늦어도 뒤늦게 파일명을 다시 정하지 않는다', () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
        if ('paperRenameUserEdits' in items) finish = callback!;
        else callback?.();
      }),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '원래 제목', authors: ['저자'], doi: '10.1234/example' },
      },
      { tab: { id: 7 } },
    );
    const saved = vi.fn();
    background.onMessage(
      {
        type: PAPER_MESSAGES.SET_USER_EDITS,
        target: { paperKey: 'doi:10.1234/example' },
        edits: { titleMain: '고친 제목' },
      },
      null,
      saved,
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finish();
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('수정값 쓰기에서 동기 예외가 나도 실패를 알리고 다음 수정을 저장한다', () => {
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('storage unavailable');
        })
        .mockImplementation((_items: unknown, callback: () => void) => callback()),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    const first = vi.fn();
    const second = vi.fn();
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/one' }, edits: { year: '2023' } },
      null,
      first,
    );
    expect(first).toHaveBeenCalledExactlyOnceWith({ success: false, paperKey: 'url:https://example.org/one' });
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/two' }, edits: { year: '2024' } },
      null,
      second,
    );
    expect(second).toHaveBeenCalledExactlyOnceWith({ success: true, paperKey: 'url:https://example.org/two' });
    expect(session.set.mock.calls[1]?.[0]).toMatchObject({
      paperRenameUserEdits: { 'url:https://example.org/two': { fields: { year: '2024' } } },
    });
    expect(
      (session.set.mock.calls[1]?.[0] as { paperRenameUserEdits: object }).paperRenameUserEdits,
    ).not.toHaveProperty('url:https://example.org/one');
  });

  it('앞선 수정 저장이 실패하면 실패한 값을 섞지 않고 다음 논문의 저장을 진행한다', () => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    const writes: Array<{ items: Record<string, unknown>; finish: () => void }> = [];
    const session = {
      get: vi.fn((_keys: unknown, callback: (value: unknown) => void) => callback({})),
      set: vi.fn((items: Record<string, unknown>, callback: () => void) => writes.push({ items, finish: callback })),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createPaperBackground();
    const first = vi.fn();
    const second = vi.fn();
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/one' }, edits: { year: '2023' } },
      null,
      first,
    );
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/two' }, edits: { year: '2024' } },
      null,
      second,
    );
    runtime.lastError = { message: 'write failed' };
    writes[0]!.finish();
    runtime.lastError = undefined;
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    expect(writes[1]!.items.paperRenameUserEdits).toEqual({
      'url:https://example.org/two': expect.objectContaining({ fields: { year: '2024' } }),
    });
    writes[1]!.finish();
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it('수정값을 읽지 못하면 원래 파일명을 유지한다', () => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    const session = {
      get: vi.fn((keys: string[], callback: (items: unknown) => void) => {
        if (keys.includes('paperRenameUserEdits')) runtime.lastError = { message: 'read failed' };
        callback({});
        runtime.lastError = undefined;
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '논문 제목', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('수정값 조회가 예외로 실패하면 수정 저장을 거절하고 기존 값을 보존한다', () => {
    const get = vi.fn(() => {
      throw new Error('read failed');
    });
    const set = vi.fn();
    vi.stubGlobal('chrome', { runtime: {}, storage: { session: { get, set } } });
    const background = createPaperBackground();
    const response = vi.fn();
    background.onMessage(
      {
        type: PAPER_MESSAGES.SET_USER_EDITS,
        target: { pageUrl: 'https://example.org/paper' },
        edits: { year: '2024' },
      },
      null,
      response,
    );
    expect(response).toHaveBeenLastCalledWith(expect.objectContaining({ success: false }));
    expect(set).not.toHaveBeenCalled();
    const has = vi.fn();
    background.hasLlmEstimate('url:https://example.org/paper', has);
    expect(has).toHaveBeenCalledWith(true);
  });

  it('수정값 조회에 실패하면 팝업에 오류를 알리고 복구 후 기존 수정값을 돌려준다', () => {
    const runtime = { lastError: undefined as { message: string } | undefined };
    let failEdits = true;
    const session = {
      get: vi.fn((keys: string[], callback: (items: unknown) => void) => {
        if (keys.includes('paperRenameUserEdits') && failEdits) {
          runtime.lastError = { message: 'read failed' };
          callback(undefined);
          runtime.lastError = undefined;
        } else if (keys.includes('paperRenameUserEdits')) {
          callback({
            paperRenameUserEdits: { 'doi:10.1234/example': { fields: { year: '2023' }, at: Date.now() } },
          });
        } else callback({});
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', { runtime, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '고고학 연구', authors: ['저자'], doi: '10.1234/example' },
      },
      { tab: { id: 7 } },
    );
    const reply = vi.fn();
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 7 }, null, reply);
    expect(reply).toHaveBeenLastCalledWith({ success: false, reason: 'storage-unavailable' });
    failEdits = false;
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 7 }, null, reply);
    expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ success: true, edits: { year: '2023' } }));
  });

  it('탭에서 수집한 정보에 사용자 수정과 AI 추정을 순서대로 얹어 반환한다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const response = vi.fn();
    const pageUrl = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
    const context = {
      pageUrl,
      capturedAt: Date.now(),
      source: 'RISS',
      metadata: { titleMain: '원래 제목', authors: ['원래 저자'] },
    };
    background.onMessage({ type: PAPER_MESSAGES.DOWNLOAD_CONTEXT, context }, { tab: { id: 7 } }, response);
    expect(background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 7 }, null, response)).toBe(true);
    const initial = response.mock.lastCall?.[0];
    expect(initial).toMatchObject({ success: true, academic: true, pageUrl, metadata: context.metadata });
    const target = { paperKey: initial.paperKey };
    background.onMessage(
      {
        type: PAPER_MESSAGES.SET_LLM_ESTIMATE,
        target,
        fields: { titleMain: '모델 제목', year: '2023' },
        provider: 'builtin',
      },
      null,
      response,
    );
    background.onMessage(
      { type: PAPER_MESSAGES.SET_USER_EDITS, target, edits: { titleMain: '수정 제목' } },
      null,
      response,
    );
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 7 }, null, response);
    expect(response).toHaveBeenLastCalledWith(
      expect.objectContaining({
        metadata: { titleMain: '수정 제목', authors: ['원래 저자'], year: '2023' },
        original: { titleMain: '원래 제목', authors: ['원래 저자'], year: '2023' },
        edits: { titleMain: '수정 제목' },
        estimateProvider: 'builtin',
      }),
    );
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 8 }, null, response);
    expect(response).toHaveBeenLastCalledWith({ success: false });
  });

  it('RISS 목록에서 연 학위논문 원문이 대학 PDF로 이동하면 팝업에 탭과 주소를 전달한다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const response = vi.fn();
    const now = Date.now();
    const query = '?p_mat_type=be54d9b8bc7cdb09&control_no=abc';
    const url = 'https://hanyang.dcollection.net/public_resource/pdf/123_456.pdf';
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/Search.do?query=test',
        capturedAt: now,
        rissThesisDetailUrl: 'https://www.riss.kr/search/detail/DetailView.do' + query,
        metadata: { titleMain: '백제 토기 연구', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    background.handleTabRelation({ id: 8, openerTabId: 7 });
    background.recordTabTop(8, 'https://www.riss.kr/search/download/FullTextDownload.do' + query, now);
    background.recordTabTop(8, url, now + 1);
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 7 }, null, response);
    expect(response).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, rissListThesis: true, rissViewerTabId: 8, rissViewerUrl: url }),
    );
  });

  it('dCollection PDF 뷰어는 같은 출처와 자료 번호의 최신 상세 정보만 불러온다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const response = vi.fn();
    const now = Date.now();
    const remember = (pageUrl: string, tabId: number, capturedAt: number, titleMain: string) =>
      background.rememberContext(
        { pageUrl, capturedAt, metadata: { titleMain, authors: ['저자'] } },
        { tab: { id: tabId } },
      );
    const pageUrl = 'https://scholar.dcollection.net/srch/srchDetail/000001';
    remember(pageUrl, 7, now - 2000, '이전 서지');
    remember(pageUrl, 8, now - 1000, '최신 서지');
    remember('https://scholar.dcollection.net/srch/srchDetail/000002', 9, now, '다른 자료');
    const viewerUrl = 'https://scholar.dcollection.net/public_resource/pdf/000001_20261214.pdf';
    background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 99, viewerUrl }, null, response);
    expect(response).toHaveBeenLastCalledWith(
      expect.objectContaining({
        success: true,
        pageUrl,
        metadata: expect.objectContaining({ titleMain: '최신 서지' }),
      }),
    );
    background.onMessage(
      { type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 99, viewerUrl: viewerUrl.replace('scholar', 'other') },
      null,
      response,
    );
    expect(response).toHaveBeenLastCalledWith({ success: false });
  });

  it('진단 기록을 켜고 조회한 다음 끄면 기록이 지워진다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const response = vi.fn();
    background.onMessage({ type: PAPER_MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED, enabled: true }, null, response);
    expect(response).toHaveBeenLastCalledWith({ success: true, enabled: true });
    background.recordDownloadDiagnostic({ status: 'skipped', reason: 'disabled' });
    background.onMessage({ type: PAPER_MESSAGES.GET_DOWNLOAD_DIAGNOSTICS }, null, response);
    expect(response).toHaveBeenLastCalledWith({ success: true, enabled: true, diagnostics: [expect.any(Object)] });
    background.onMessage({ type: PAPER_MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED, enabled: false }, null, response);
    background.onMessage({ type: PAPER_MESSAGES.GET_DOWNLOAD_DIAGNOSTICS }, null, response);
    expect(response).toHaveBeenLastCalledWith({ success: true, enabled: false, diagnostics: [] });
  });

  it('같은 탭의 논문 다운로드에 서지 파일명을 제안하고 비활성화하면 제안하지 않는다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const decide = vi.fn();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        source: 'RISS',
        metadata: { titleMain: '고고학 연구', authors: ['홍길동'], year: '2024' },
      },
      { tab: { id: 7 } },
    );
    const download = { url: 'https://www.riss.kr/download/paper.pdf', filename: 'paper.pdf', tabId: 7 };
    background.decidePaperFilename(download, decide);
    expect(decide).toHaveBeenCalledOnce();
    expect(decide.mock.calls[0]?.[0]).toMatchObject({
      filename: expect.stringContaining('고고학 연구'),
      conflictAction: 'uniquify',
    });
    background._state.setSettings({ enabled: false });
    background.decidePaperFilename(download, decide);
    expect(decide).toHaveBeenLastCalledWith(undefined);
  });

  it('보고서 확장이 받은 다운로드와 논문이 아닌 파일은 이름을 바꾸지 않는다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    const decide = vi.fn();
    background.decidePaperFilename({ byExtensionName: '국가유산 보고서 파일명 정리' }, decide);
    background.decidePaperFilename({ url: 'https://example.org/image.png', tabId: 7 }, decide);
    expect(decide).toHaveBeenCalledTimes(2);
    expect(decide).toHaveBeenNthCalledWith(1, undefined);
    expect(decide).toHaveBeenNthCalledWith(2, undefined);
  });

  it.each(['missing', 'throws'])('운영체제 정보가 %s여도 안전한 길이로 파일명을 만든다', (condition) => {
    vi.stubGlobal('chrome', {});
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
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/detail/1',
        capturedAt: Date.now(),
        metadata: { titleMain: '고고학'.repeat(55), authors: ['홍길동'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).toHaveBeenCalledOnce();
    const filename = (decide.mock.calls[0]?.[0] as { filename: string }).filename;
    expect(filename).toContain('고고학');
    expect(new TextEncoder().encode(filename).length).toBeLessThanOrEqual(235);
  });

  it.each([
    ['최신 운영체제 정보', { userAgentData: { platform: 'Windows' }, platform: 'MacIntel' }, true],
    ['사용자 에이전트', { platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, true],
    ['정보 없음', { platform: '', userAgent: '' }, false],
  ])('%s를 이용해 논문 파일명의 길이를 제한한다', (_label, navigatorInfo, windows) => {
    vi.stubGlobal('chrome', {});
    vi.stubGlobal('navigator', navigatorInfo);
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/detail/1',
        capturedAt: Date.now(),
        metadata: { titleMain: '고고학'.repeat(55), authors: ['홍길동'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).toHaveBeenCalledOnce();
    const result = (decide.mock.calls[0]?.[0] as { filename: string }).filename;
    expect(result).toContain('고고학');
    expect(result.length).toBeLessThanOrEqual(180);
    const bytes = new TextEncoder().encode(result).length;
    if (windows) expect(bytes).toBeGreaterThan(235);
    else expect(bytes).toBeLessThanOrEqual(235);
  });

  it('잘못된 탭 이벤트와 자기 자신을 부모로 가리키는 이벤트는 수집한 논문 정보를 지우지 않는다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    background.rememberContext(
      { pageUrl: 'https://www.riss.kr/detail/1', capturedAt: Date.now(), metadata: { titleMain: '백제 토기 연구' } },
      { tab: { id: 7 } },
    );
    background.recordHiddenTop(-1);
    background.handleTabRelation({ id: 7, openerTabId: 7 });
    background.handleTabRelation(null);
    expect(background._state.pendingContexts).toHaveLength(1);
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('백제 토기 연구') }),
    );
  });

  it('주소가 보이지 않는 새 페이지가 열리면 시각이 없어도 이전 일회성 서지는 지운다', () => {
    vi.stubGlobal('chrome', {});
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/detail/1',
        capturedAt: Date.now(),
        trust: 'one-shot',
        metadata: { titleMain: '이전 논문', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    expect(background._state.pendingContexts).toHaveLength(1);
    background.recordHiddenTop(7);
    expect(background._state.pendingContexts).toHaveLength(0);
  });

  it('사이트별로 자동 변경을 끄면 해당 사이트만 원래 파일명을 유지한다', () => {
    vi.stubGlobal('chrome', {});
    const siteDisabled = vi.fn((url: unknown) => String(url).includes('www.riss.kr'));
    const background = createPaperBackground({ siteDisabled });
    const remember = (pageUrl: string, tabId: number, title: string) =>
      background.rememberContext(
        { pageUrl, capturedAt: Date.now(), metadata: { titleMain: title, authors: ['저자'] } },
        { tab: { id: tabId } },
      );
    remember('https://www.riss.kr/detail/1', 7, '꺼진 사이트 논문');
    remember('https://www.kci.go.kr/detail/2', 8, '켜진 사이트 논문');
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(decide).toHaveBeenLastCalledWith(undefined);
    background.decidePaperFilename({ url: 'https://www.kci.go.kr/paper.pdf', tabId: 8 }, decide);
    expect(decide).toHaveBeenLastCalledWith(
      expect.objectContaining({ filename: expect.stringContaining('켜진 사이트 논문') }),
    );
    expect(siteDisabled).toHaveBeenCalledTimes(2);
  });

  it.each(['empty', 'error'] as const)('논문 파일명 생성 결과가 %s일 때 원래 다운로드 이름을 유지한다', (failure) => {
    vi.stubGlobal('chrome', { runtime: {} });
    const render = vi.spyOn(filename, 'renderPaperFilename');
    if (failure === 'empty') render.mockReturnValue('');
    else
      render.mockImplementation(() => {
        throw new Error('invalid template');
      });
    try {
      const background = createPaperBackground();
      background.rememberContext(
        {
          pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
          capturedAt: Date.now(),
          metadata: { titleMain: '논문 제목', authors: ['저자'] },
        },
        { tab: { id: 7 } },
      );
      const decide = vi.fn();
      background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
      expect(render).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    } finally {
      render.mockRestore();
    }
  });

  it('사이트 설정 확인이 실패하면 다운로드를 막거나 임의의 이름을 제안하지 않는다', () => {
    vi.stubGlobal('chrome', {});
    const siteDisabled = vi.fn(() => {
      throw new Error('site settings unavailable');
    });
    const background = createPaperBackground({ siteDisabled });
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/detail/1',
        capturedAt: Date.now(),
        metadata: { titleMain: '고고학 연구', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(siteDisabled).toHaveBeenCalledOnce();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('활성 탭 조회가 비동기로 끝난 뒤 사이트 설정에 오류가 나도 원래 이름으로 바로 진행한다', () => {
    vi.useFakeTimers();
    let finishQuery: ((tabs: unknown[]) => void) | undefined;
    vi.stubGlobal('chrome', {
      runtime: {},
      tabs: {
        query: (_query: unknown, callback: (tabs: unknown[]) => void) => {
          finishQuery = callback;
        },
      },
    });
    const background = createPaperBackground({
      siteDisabled: () => {
        throw new Error('site settings unavailable');
      },
    });
    background.rememberContext(
      { pageUrl: 'https://www.riss.kr/detail/1', capturedAt: Date.now(), metadata: { titleMain: '고고학 연구' } },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(finishQuery).toBeTypeOf('function');
    expect(() => finishQuery?.([{ id: 7 }])).not.toThrow();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
  });

  it('설정 저장소가 응답하지 않아도 다운로드는 시간 제한 후 진행한다', () => {
    vi.useFakeTimers();
    let finish: ((items: Record<string, unknown>) => void) | undefined;
    const get = vi.fn((_keys: unknown, callback: (items: Record<string, unknown>) => void) => {
      finish = callback;
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { sync: { get } } });
    const background = createPaperBackground();
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(get).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(3299);
    expect(decide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finish?.({});
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
  });

  it('논문 출처 저장소가 즉시 예외를 내도 다운로드를 원래 이름으로 진행한다', () => {
    vi.useFakeTimers();
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (keys.includes('paperRenameRecentContexts')) throw new Error('session unavailable');
        callback({});
      }),
      set: vi.fn(),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    const decide = vi.fn();
    expect(() =>
      background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide),
    ).not.toThrow();
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(session.set).not.toHaveBeenCalled();
  });

  it('논문 기능 상태 표시가 예외를 내도 다운로드를 원래 이름으로 진행한다', () => {
    vi.useFakeTimers();
    vi.stubGlobal('chrome', { runtime: {} });
    const background = createPaperBackground({
      onEnabledChange: () => {
        throw new Error('toolbar unavailable');
      },
    });
    const decide = vi.fn();
    expect(() =>
      background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide),
    ).not.toThrow();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
  });

  it('논문 출처 저장소의 동기 오류가 복구되면 다음 다운로드에서 서지를 다시 읽는다', () => {
    vi.useFakeTimers();
    let fail = true;
    const entry = {
      tabId: 7,
      frameId: 0,
      context: {
        pageUrl: 'https://www.riss.kr/detail/1',
        capturedAt: Date.now(),
        metadata: { titleMain: '복구된 논문' },
      },
    };
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (!keys.includes('paperRenameRecentContexts')) return callback({});
        if (fail) throw new Error('session unavailable');
        callback({ paperRenameRecentContexts: [entry], paperRenamePageContexts: [entry] });
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    const decide = vi.fn();
    const download = { url: 'https://www.riss.kr/paper.pdf', tabId: 7 };
    background.decidePaperFilename(download, decide);
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    fail = false;
    background.decidePaperFilename(download, decide);
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenLastCalledWith(
      expect.objectContaining({ filename: expect.stringContaining('복구된 논문') }),
    );
  });

  it('시간 초과 뒤 기능이 꺼진 설정이 도착해도 다운로드에 중복 응답하지 않는다', () => {
    vi.useFakeTimers();
    let finish!: (items: Record<string, unknown>) => void;
    const get = vi.fn((_keys: unknown, callback: (items: Record<string, unknown>) => void) => {
      finish = callback;
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { sync: { get } } });
    const background = createPaperBackground();
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finish({ settings: { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled, paper: false } } });
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('시간 초과 뒤 논문 출처 복원이 끝나도 활성 탭 조회나 이름 결정을 다시 하지 않는다', () => {
    vi.useFakeTimers();
    let finishRestore!: (items: Record<string, unknown>) => void;
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (keys.includes('paperRenameRecentContexts')) finishRestore = callback;
        else callback({});
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    const query = vi.fn();
    vi.stubGlobal('chrome', { runtime: {}, storage: { session }, tabs: { query } });
    const background = createPaperBackground();
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(finishRestore).toBeTypeOf('function');
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finishRestore({
      paperRenameRecentContexts: [
        {
          tabId: 7,
          frameId: 0,
          context: {
            pageUrl: 'https://www.riss.kr/detail/1',
            capturedAt: Date.now(),
            metadata: { titleMain: '늦은 제목' },
          },
        },
      ],
    });
    vi.runAllTimers();
    expect(query).not.toHaveBeenCalled();
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('늦은 논문 재조회가 다운로드 시간 제한 뒤 끝나도 파일명을 다시 정하지 않는다', () => {
    vi.useFakeTimers();
    let finishSecond!: (items: Record<string, unknown>) => void;
    let contextReads = 0;
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (!keys.includes('paperRenameRecentContexts')) return callback({});
        contextReads += 1;
        if (contextReads === 1) callback({});
        else finishSecond = callback;
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    vi.advanceTimersByTime(800);
    expect(finishSecond).toBeTypeOf('function');
    vi.advanceTimersByTime(2500);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finishSecond({
      paperRenameRecentContexts: [
        {
          tabId: 7,
          frameId: 0,
          context: {
            pageUrl: 'https://www.riss.kr/detail/1',
            capturedAt: Date.now(),
            metadata: { titleMain: '늦은 논문' },
          },
        },
      ],
    });
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('늦게 시작된 포커스 조회가 다운로드 시간 제한 뒤 끝나도 다시 응답하지 않는다', () => {
    vi.useFakeTimers();
    let finishRestore!: (items: Record<string, unknown>) => void;
    let finishQuery!: (tabs: unknown[]) => void;
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (keys.includes('paperRenameRecentContexts')) finishRestore = callback;
        else callback({});
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', {
      runtime: {},
      storage: { session },
      tabs: { query: (_query: unknown, callback: (tabs: unknown[]) => void) => (finishQuery = callback) },
    });
    const background = createPaperBackground();
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    vi.advanceTimersByTime(3000);
    finishRestore({});
    expect(finishQuery).toBeTypeOf('function');
    vi.advanceTimersByTime(300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finishQuery([{ id: 7 }]);
    vi.advanceTimersByTime(1000);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('활성 탭 조회 중 논문 기능이 꺼지면 이름을 바꾸지 않고 비활성 사유를 기록한다', () => {
    vi.useFakeTimers();
    let finishQuery!: (tabs: unknown[]) => void;
    vi.stubGlobal('chrome', {
      runtime: {},
      tabs: { query: (_query: unknown, callback: (tabs: unknown[]) => void) => (finishQuery = callback) },
    });
    const background = createPaperBackground();
    background._state.setDiagnosticsEnabled(true);
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '기존 논문', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename(
      { url: 'https://unrelated.example/paper.pdf', referrer: 'https://unrelated.example/view', filename: 'paper.pdf' },
      decide,
    );
    expect(finishQuery).toBeTypeOf('function');
    background._state.setSettings({ enabled: false });
    finishQuery([]);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(background._state.recentDiagnostics[0]).toMatchObject({ status: 'skipped', reason: 'disabled' });
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
  });

  it('포커스 조회 중 다운로드 주소가 보고서 사이트로 바뀌면 논문 이름을 붙이지 않는다', () => {
    vi.useFakeTimers();
    let finishQuery!: (tabs: unknown[]) => void;
    vi.stubGlobal('chrome', {
      runtime: {},
      tabs: { query: (_query: unknown, callback: (tabs: unknown[]) => void) => (finishQuery = callback) },
    });
    const background = createPaperBackground();
    background._state.setDiagnosticsEnabled(true);
    background.rememberContext(
      { pageUrl: 'https://www.riss.kr/detail/1', capturedAt: Date.now(), metadata: { titleMain: '논문 제목' } },
      { tab: { id: 7 } },
    );
    const download = {
      url: 'https://files.example.org/paper.pdf',
      referrer: 'https://viewer.example.org/view',
      finalUrl: '',
    };
    const decide = vi.fn();
    background.decidePaperFilename(download, decide);
    expect(finishQuery).toBeTypeOf('function');
    download.finalUrl = 'https://www.khs.go.kr/report.pdf';
    finishQuery([]);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(background._state.recentDiagnostics[0]).toMatchObject({ status: 'skipped', reason: 'blacklisted' });
  });

  it('활성 탭 조회가 멈추거나 늦게 응답해도 파일명 결정은 한 번만 한다', () => {
    vi.useFakeTimers();
    let finish: ((tabs: unknown[]) => void) | undefined;
    const query = vi.fn((_query: unknown, callback: (tabs: unknown[]) => void) => {
      finish = callback;
    });
    vi.stubGlobal('chrome', { runtime: {}, tabs: { query } });
    const background = createPaperBackground();
    const decide = vi.fn();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        source: 'RISS',
        metadata: { titleMain: '자료 제목', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(query).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(699);
    expect(decide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('자료 제목') }),
    );
    finish?.([{ id: 7 }]);
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
  });

  it.each([undefined, { id: 2 }])(
    '포커스 창 정보 %j에 맞는 탭이 없어도 확인된 탭의 논문을 사용한다',
    (focusedWindow) => {
      const query = vi.fn((_query: unknown, callback: (tabs: unknown[]) => void) => callback([{ id: 7, windowId: 1 }]));
      const getLastFocused = vi.fn((_options: unknown, callback: (window: unknown) => void) => callback(focusedWindow));
      vi.stubGlobal('chrome', { runtime: {}, tabs: { query }, windows: { getLastFocused } });
      const background = createPaperBackground();
      background.rememberContext(
        {
          pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
          capturedAt: Date.now(),
          metadata: { titleMain: '자료 제목', authors: ['저자'] },
        },
        { tab: { id: 7 } },
      );
      const decide = vi.fn();
      background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
      expect(getLastFocused).toHaveBeenCalledOnce();
      expect(decide).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ filename: expect.stringContaining('자료 제목') }),
      );
    },
  );

  it('사용자 수정 정보 조회가 늦어 시간 제한을 넘으면 나중에 응답해도 다운로드 이름을 다시 정하지 않는다', () => {
    vi.useFakeTimers();
    let finishEdits: ((items: Record<string, unknown>) => void) | undefined;
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (keys.includes('paperRenameUserEdits')) finishEdits = callback;
        else callback({});
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '자료 제목', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(finishEdits).toBeTypeOf('function');
    vi.advanceTimersByTime(3300);
    expect(decide).toHaveBeenCalledExactlyOnceWith(undefined);
    finishEdits?.({});
    vi.runAllTimers();
    expect(decide).toHaveBeenCalledOnce();
  });

  it('다운로드 결정이 수정값을 기다리는 동안 서지가 사라져도 안전하게 끝낸다', () => {
    let finishEdits!: (items: Record<string, unknown>) => void;
    const session = {
      get: vi.fn((keys: string[], callback: (items: Record<string, unknown>) => void) => {
        if (keys.includes('paperRenameUserEdits')) finishEdits = callback;
        else callback({});
      }),
      set: vi.fn((_items: unknown, callback?: () => void) => callback?.()),
    };
    vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        metadata: { titleMain: '이전 논문', authors: ['김연구'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(finishEdits).toBeTypeOf('function');
    delete background._state.pendingContexts[0]!.context.metadata;
    expect(() => finishEdits({})).not.toThrow();
    expect(decide).toHaveBeenCalledOnce();
    expect(JSON.stringify(decide.mock.calls)).not.toContain('이전 논문');
  });

  it('설정과 활성 탭 조회가 예외를 던져도 수집된 서지로 다운로드를 마친다', () => {
    const syncGet = vi.fn(() => {
      throw new Error('settings unavailable');
    });
    const query = vi.fn(() => {
      throw new Error('tabs unavailable');
    });
    vi.stubGlobal('chrome', { runtime: {}, storage: { sync: { get: syncGet } }, tabs: { query } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        source: 'RISS',
        metadata: { titleMain: '자료 제목', authors: ['저자'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(syncGet).toHaveBeenCalled();
    expect(query).toHaveBeenCalledOnce();
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('자료 제목') }),
    );
  });

  it('활성 탭 목록이 비어 있거나 창 정보를 못 읽어도 같은 탭의 서지로 파일명을 정한다', () => {
    const query = vi.fn((_query, callback) => callback(undefined));
    vi.stubGlobal('chrome', { runtime: {}, tabs: { query } });
    const background = createPaperBackground();
    background.rememberContext(
      {
        pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
        capturedAt: Date.now(),
        source: 'RISS',
        metadata: { titleMain: '백제 토기 연구', authors: ['김연구'] },
      },
      { tab: { id: 7 } },
    );
    const decide = vi.fn();
    background.decidePaperFilename({ url: 'https://www.riss.kr/paper.pdf', tabId: 7 }, decide);
    expect(query).toHaveBeenCalledOnce();
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filename: expect.stringContaining('백제 토기 연구') }),
    );
  });
});

it('탭의 로딩은 서지를 유지하고 실제 이동이나 종료는 이전 페이지 정보를 지운다', () => {
  let updated: (tabId: number, change: { status?: string; url?: string }, tab: { url?: string }) => void = () => {};
  let removed: (tabId: number) => void = () => {};
  const event = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    tabs: {
      onUpdated: { addListener: (fn: typeof updated) => (updated = fn) },
      onRemoved: { addListener: (fn: typeof removed) => (removed = fn) },
    },
  });
  const background = createPaperBackground();
  background.registerListeners();
  const pageUrl = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
  const context = {
    pageUrl,
    capturedAt: Date.now(),
    source: 'RISS',
    metadata: { titleMain: '논문 제목', authors: ['저자'] },
  };
  const reply = vi.fn();
  const get = (tabId: number) => background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId }, null, reply);
  background.rememberContext(context, { tab: { id: 3 } });
  updated(3, { status: 'loading' }, {});
  get(3);
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ success: true, pageUrl }));
  updated(3, { url: 'https://example.org/' }, { url: 'https://example.org/' });
  get(3);
  expect(reply).toHaveBeenLastCalledWith({ success: false });
  background.rememberContext(context, { tab: { id: 4 } });
  updated(4, { status: 'complete' }, {});
  get(4);
  expect(reply).toHaveBeenLastCalledWith({ success: false });
  background.rememberContext(context, { tab: { id: 5 } });
  removed(5);
  get(5);
  expect(reply).toHaveBeenLastCalledWith({ success: false });
});

it('새 자식 탭의 부모 관계를 기록해 원문 다운로드와 연결하고 잘못된 탭 정보는 무시한다', () => {
  let created: (tab: { id?: number; openerTabId?: number } | null) => void = () => {};
  const event = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    tabs: { onCreated: { addListener: (fn: typeof created) => (created = fn) } },
  });
  const background = createPaperBackground();
  background.registerListeners();
  const now = Date.now();
  background.rememberContext(
    {
      pageUrl: 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1',
      capturedAt: now,
      source: 'RISS',
      metadata: { titleMain: '백제 고고학 연구', authors: ['김연구'] },
    },
    { tab: { id: 3 } },
  );
  created(null);
  created({ id: -1, openerTabId: 3 });
  created({ id: 5 });
  created({ id: 4, openerTabId: 3 });
  background.recordTabTop(4, 'https://www.riss.kr/viewer', now);
  const result = background.selectContextMatch({ tabId: 4, url: 'https://www.riss.kr/download/file.pdf' }, now);
  expect(result?.entry.tabId).toBe(3);
  expect(result?.entry.context.metadata?.titleMain).toBe('백제 고고학 연구');
});

it('저장된 논문 정보를 복원하는 동안 닫힌 탭은 되살리지 않고 다른 탭은 유지한다', () => {
  let finish!: (items: Record<string, unknown>) => void;
  let stored: Record<string, unknown> | undefined;
  const session = {
    get: vi.fn((_keys: string[], callback: typeof finish) => (stored ? callback(stored) : (finish = callback))),
    set: vi.fn((items: Record<string, unknown>, callback?: () => void) => {
      stored = items;
      callback?.();
    }),
  };
  vi.stubGlobal('chrome', { runtime: {}, storage: { session } });
  const background = createPaperBackground();
  const now = Date.now();
  const entry = (tabId: number) => ({
    tabId,
    frameId: 0,
    context: {
      capturedAt: now,
      pageUrl: `https://www.riss.kr/detail/${tabId}`,
      metadata: { titleMain: `논문 ${tabId}`, authors: ['저자'] },
    },
  });
  const closed = entry(3);
  const open = entry(4);
  const restored = vi.fn();
  background.restoreContexts(restored);
  background.forgetTabContexts(3);
  finish({ paperRenameRecentContexts: [closed, open], paperRenamePageContexts: [closed, open] });
  expect(restored).toHaveBeenCalledOnce();
  expect(background._state.pendingContexts.map((item) => item.tabId)).toEqual([4]);
  const reply = vi.fn();
  background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 3 }, null, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: false });
  background.onMessage({ type: PAPER_MESSAGES.GET_TAB_PAGE_INFO, tabId: 4 }, null, reply);
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ success: true, pageUrl: open.context.pageUrl }));
});

it('진단 기록은 저장소에 유지되고 지우기 요청으로 삭제된다', () => {
  const values: Record<string, unknown> = {};
  const local = {
    get: vi.fn((key: string, callback: (items: Record<string, unknown>) => void) => callback({ [key]: values[key] })),
    set: vi.fn((items: Record<string, unknown>, callback: () => void) => {
      Object.assign(values, structuredClone(items));
      callback();
    }),
  };
  const event = { addListener: vi.fn() };
  vi.stubGlobal('chrome', { runtime: { onInstalled: event, onStartup: event }, storage: { local } });
  const background = createPaperBackground();
  const reply = vi.fn();
  background.onMessage({ type: PAPER_MESSAGES.SET_DOWNLOAD_DIAGNOSTICS_ENABLED, enabled: true }, null, reply);
  background.recordDownloadDiagnostic({
    status: 'skipped',
    reason: 'disabled',
    downloadItem: { filename: 'paper.pdf' },
  });
  const restarted = createPaperBackground();
  restarted.registerListeners();
  restarted.onMessage({ type: PAPER_MESSAGES.GET_DOWNLOAD_DIAGNOSTICS }, null, reply);
  expect(reply).toHaveBeenLastCalledWith(
    expect.objectContaining({
      success: true,
      enabled: true,
      diagnostics: [expect.objectContaining({ reason: 'disabled' })],
    }),
  );
  restarted.onMessage({ type: PAPER_MESSAGES.CLEAR_DOWNLOAD_DIAGNOSTICS }, null, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: true, enabled: true });
  restarted.onMessage({ type: PAPER_MESSAGES.GET_DOWNLOAD_DIAGNOSTICS }, null, reply);
  expect(reply).toHaveBeenLastCalledWith({ success: true, enabled: true, diagnostics: [] });
});

it('진단 설정이 다른 화면에서 꺼지면 메모리 기록을 지우고 관련 없는 설정 변경은 무시한다', () => {
  let changed!: (changes: Record<string, { newValue?: unknown }>, area: string) => void;
  const get = vi.fn((_keys: unknown, callback: (items: Record<string, unknown>) => void) => callback({}));
  const event = { addListener: vi.fn() };
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: event },
    storage: { sync: { get }, onChanged: { addListener: (fn: typeof changed) => (changed = fn) } },
  });
  const background = createPaperBackground();
  background.registerListeners();
  const initialReads = get.mock.calls.length;
  background._state.setDiagnosticsEnabled(true);
  background.recordDownloadDiagnostic({ status: 'skipped', downloadItem: { filename: 'paper.pdf' } });
  expect(background._state.recentDiagnostics).toHaveLength(1);
  changed({ paperRenameDiagnosticsEnabled: { newValue: true } }, 'local');
  expect(background._state.recentDiagnostics).toHaveLength(1);
  changed({ paperRenameDiagnosticsEnabled: { newValue: false } }, 'local');
  expect(background._state.recentDiagnostics).toEqual([]);
  changed({ unrelated: { newValue: 1 } }, 'sync');
  changed(null as unknown as Record<string, { newValue?: unknown }>, 'sync');
  expect(get).toHaveBeenCalledTimes(initialReads);
  changed({ settings: { newValue: {} } }, 'sync');
  expect(get.mock.calls.length).toBeGreaterThan(initialReads);
});

it('설치 시 이전 로컬 저장소 삭제 기능이 없어도 설정을 다시 읽는다', () => {
  let installed!: () => void;
  const startup = { addListener: vi.fn() };
  const get = vi.fn((_keys: unknown, callback: (items: unknown) => void) => callback({}));
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: { addListener: (fn: typeof installed) => (installed = fn) }, onStartup: startup },
    storage: { sync: { get } },
  });
  const background = createPaperBackground();
  background.registerListeners();
  expect(get).toHaveBeenCalledOnce();
  expect(() => installed()).not.toThrow();
  expect(get).toHaveBeenCalledTimes(2);
});

it('Chrome 재시작 시 논문 기능 설정을 다시 읽어 툴바 상태에 반영한다', () => {
  let startup!: () => void;
  let enabled = true;
  const event = { addListener: vi.fn() };
  const get = vi.fn((_keys: unknown, callback: (items: unknown) => void) =>
    callback({ settings: { ...DEFAULT_SETTINGS, enabled: { ...DEFAULT_SETTINGS.enabled, paper: enabled } } }),
  );
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: event, onStartup: { addListener: (fn: typeof startup) => (startup = fn) } },
    storage: { sync: { get } },
  });
  const onEnabledChange = vi.fn();
  const background = createPaperBackground({ onEnabledChange });
  background.registerListeners();
  expect(onEnabledChange).toHaveBeenLastCalledWith(true);
  enabled = false;
  startup();
  expect(get).toHaveBeenCalledTimes(2);
  expect(onEnabledChange).toHaveBeenLastCalledWith(false);
});
it('학술 사이트의 보고서 메타데이터를 원래 다운로드 이벤트에 연결한다', () => {
  vi.stubGlobal('chrome', {});
  const bg = createPaperBackground();
  bg.rememberContext(
    {
      pageUrl: 'https://heripo.app/basecamp?reportId=1',
      capturedAt: Date.now(),
      source: 'heripo',
      metadata: { titleMain: '부여 유적', authors: ['조사기관'], year: '2024', documentType: 'report' },
    },
    { tab: { id: 7 } },
  );
  const download = { url: 'https://heripo.app/files/report.pdf', filename: 'report.pdf', tabId: 7 };
  bg.decidePaperFilename(download, vi.fn());
  expect(reportLocations.has(download)).toBe(true);
  expect(reportLocations.has({ ...download })).toBe(false);
});
