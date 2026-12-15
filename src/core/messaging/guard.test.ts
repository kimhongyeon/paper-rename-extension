import { describe, expect, it } from 'vitest';
import { guardMessage, PAYLOAD_LIMITS } from './guard';
import { LLM_MESSAGES, PAPER_MESSAGES, REPORT_MESSAGES, LLM_PAGE_TEXT_MAX_CHARS } from './messages';

const SELF = 'self';
const content = (url: string) => ({ id: SELF, url, tab: { id: 1 }, frameId: 0 });
const page = { id: SELF, url: `chrome-extension://${SELF}/popup.html` };

describe('자동 분석과 보고서 메시지의 검증', () => {
  const sender = content('https://www.kci.go.kr/article');
  it.each([
    { text: '' },
    { text: ' '.repeat(10) },
    { text: 'x'.repeat(LLM_PAGE_TEXT_MAX_CHARS + 1) },
    { text: '본문', doi: 'x'.repeat(PAYLOAD_LIMITS.TEXT + 1) },
    { text: '본문', title: Symbol('invalid') },
  ])('자동 분석의 잘못된 입력을 거부한다 %#', (payload) => {
    expect(guardMessage({ type: LLM_MESSAGES.AUTO_EXTRACT, ...payload }, sender, SELF)).toEqual({
      ok: false,
      reason: 'bad-payload',
    });
  });
  it('자동 분석의 출처는 발신 프레임으로 정하고 숫자 제목은 비운다', () => {
    const result = guardMessage(
      { type: LLM_MESSAGES.AUTO_EXTRACT, pageUrl: 'https://other.example/', text: '본문', title: 1 },
      sender,
      SELF,
    );
    expect(result).toEqual({
      ok: true,
      message: { type: LLM_MESSAGES.AUTO_EXTRACT, pageUrl: sender.url, doi: '', title: '', text: '본문' },
    });
  });
  it('보고서 정보에 중첩 객체나 지나치게 긴 값이 있으면 거부한다', () => {
    const reportSender = content('https://www.heritage.go.kr/report');
    expect(guardMessage({ type: REPORT_MESSAGES.PAGE_READY, extra: Symbol('invalid') }, reportSender, SELF)).toEqual({
      ok: false,
      reason: 'bad-payload',
    });
    expect(
      guardMessage({ type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED, metadata: { nested: {} } }, reportSender, SELF),
    ).toEqual({ ok: false, reason: 'bad-payload' });
    expect(
      guardMessage(
        {
          type: REPORT_MESSAGES.REPORT_METADATA_EXTRACTED,
          metadata: { reportTitle: '제목', url: 'https://other.example' },
        },
        reportSender,
        SELF,
      ),
    ).toMatchObject({ ok: true, message: { metadata: { url: reportSender.url } } });
  });
  it('순환 참조된 모델 입력과 사용량 설정은 거부한다', () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(guardMessage({ type: LLM_MESSAGES.RUN, task: 'extract-bib', input: cycle }, page, SELF)).toEqual({
      ok: false,
      reason: 'bad-payload',
    });
    expect(guardMessage({ type: LLM_MESSAGES.USAGE_SAVE, settings: cycle }, page, SELF)).toEqual({
      ok: false,
      reason: 'bad-payload',
    });
  });

  it('입력이 없는 실행과 실행 식별자가 있는 실행을 전달한다', () => {
    expect(guardMessage({ type: LLM_MESSAGES.RUN, task: 'extract-bib' }, page, SELF)).toEqual({
      ok: true,
      message: { type: LLM_MESSAGES.RUN, task: 'extract-bib', input: undefined },
    });
    expect(
      guardMessage({ type: LLM_MESSAGES.RUN, task: 'extract-bib', prefer: 'external', runId: 'run-1' }, page, SELF),
    ).toEqual({
      ok: true,
      message: { type: LLM_MESSAGES.RUN, task: 'extract-bib', input: undefined, prefer: 'external', runId: 'run-1' },
    });
    expect(guardMessage({ type: PAPER_MESSAGES.SET_LLM_ESTIMATE, target: {}, fields: null }, page, SELF)).toEqual({
      ok: false,
      reason: 'bad-payload',
    });
  });

  it('보고서 프레임 URL이 없으면 발신 출처를 기준으로 판정한다', () => {
    const sender = { id: SELF, origin: 'https://www.heritage.go.kr', tab: { id: 1 } };
    expect(guardMessage({ type: REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST }, sender, SELF)).toEqual({
      ok: true,
      message: { type: REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST },
    });
    expect(
      guardMessage({ type: REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST }, { ...sender, origin: 'null' }, SELF),
    ).toEqual({
      ok: false,
      reason: 'not-report-frame',
    });
  });
});

describe('설정 및 편집 메시지의 유효성 검사', () => {
  it.each([
    { type: PAPER_MESSAGES.SET_USER_EDITS, target: null, edits: {} },
    { type: PAPER_MESSAGES.SET_USER_EDITS, target: {}, edits: { title: 'x'.repeat(2001) } },
    { type: PAPER_MESSAGES.SET_LLM_ESTIMATE, target: {}, fields: { title: 'x'.repeat(2001) } },
    { type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target: null },
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, pageUrl: 1, adapter: null },
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, host: 'x'.repeat(254), adapter: null },
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, adapter: [] },
    { type: PAPER_MESSAGES.SET_USER_ADAPTER, adapter: { value: 'x'.repeat(20001) } },
    { type: LLM_MESSAGES.VAULT_UNLOCK, password: 1 },
    { type: LLM_MESSAGES.VAULT_SET_AUTO_LOCK, minutes: '5' },
    { type: LLM_MESSAGES.SAVE_CONFIG, activeExternal: 1 },
    { type: LLM_MESSAGES.SAVE_CONFIG, model: { provider: 'openai' } },
    { type: LLM_MESSAGES.SAVE_CONFIG, model: { provider: 'openai', id: 'x'.repeat(201) } },
    { type: LLM_MESSAGES.SAVE_CONFIG, compatibleBaseUrl: 3 },
    { type: LLM_MESSAGES.SAVE_CONFIG, compatibleDisableReasoning: 1 },
    { type: LLM_MESSAGES.SAVE_CONFIG, preferExternal: 1 },
    { type: LLM_MESSAGES.SAVE_CONFIG, autoEnrichExternal: 1 },
  ])('잘못된 값을 거부한다 %#', (message) => {
    expect(guardMessage(message, page, SELF)).toEqual({ ok: false, reason: 'bad-payload' });
  });

  it('유효한 설정과 편집 값을 전달한다', () => {
    const messages = [
      { type: PAPER_MESSAGES.SET_USER_EDITS, target: { pageUrl: 'https://example.org/' }, edits: { title: '제목' } },
      { type: PAPER_MESSAGES.SET_LLM_ESTIMATE, target: {}, fields: { title: '제목' }, provider: 'builtin' },
      { type: PAPER_MESSAGES.GET_LLM_ESTIMATE, target: {} },
      { type: PAPER_MESSAGES.SET_USER_ADAPTER, host: 'example.org', adapter: { labels: {} } },
      { type: LLM_MESSAGES.VAULT_SET_AUTO_LOCK, minutes: 5 },
      {
        type: LLM_MESSAGES.SAVE_CONFIG,
        activeExternal: null,
        model: { provider: 'openai', id: 'test' },
        compatibleBaseUrl: 'https://example.org',
        compatibleDisableReasoning: true,
        preferExternal: false,
        autoEnrichExternal: true,
      },
    ];
    for (const message of messages) expect(guardMessage(message, page, SELF)).toEqual({ ok: true, message });
  });
});

describe('guardMessage — 발신자', () => {
  it('다른 확장이 보낸 메시지는 받지 않는다', () => {
    const r = guardMessage(
      { type: 'paper-rename-download-context', context: {} },
      { ...content('https://www.riss.kr/'), id: 'x' },
      SELF,
    );
    expect(r).toEqual({ ok: false, reason: 'foreign-sender' });
  });
  it('콘텐츠 메시지는 탭이 있어야 한다', () => {
    expect(
      guardMessage(
        { type: 'paper-rename-download-context', context: {} },
        { id: SELF, url: 'https://www.riss.kr/' },
        SELF,
      ),
    ).toEqual({
      ok: false,
      reason: 'not-content-script',
    });
  });
  it('팝업·진단 메시지는 확장 페이지에서만 받는다', () => {
    expect(
      guardMessage({ type: 'paper-rename-get-download-diagnostics' }, content('https://www.riss.kr/'), SELF),
    ).toEqual({
      ok: false,
      reason: 'not-extension-page',
    });
    expect(guardMessage({ type: 'paper-rename-get-download-diagnostics' }, page, SELF).ok).toBe(true);
    expect(guardMessage({ type: 'paper-rename-get-tab-page-info', tabId: 3 }, page, SELF).ok).toBe(true);
    expect(guardMessage({ type: 'paper-rename-get-tab-page-info', tabId: 'x' }, page, SELF).ok).toBe(false);
  });
  it('보고서 콘텐츠 메시지는 보고서 프레임에서만 받는다', () => {
    const message = { type: 'arch-report-page-ready', source: 'heritage', pageUrl: 'https://www.heritage.go.kr/' };
    expect(guardMessage(message, content('https://www.heritage.go.kr/'), SELF).ok).toBe(true);
    expect(guardMessage(message, content('https://www.riss.kr/'), SELF)).toEqual({
      ok: false,
      reason: 'not-report-frame',
    });
    expect(guardMessage(message, content('https://heritage-go-kr.evil.example/'), SELF).ok).toBe(false);
  });
  it('백그라운드가 받지 않는 종류(백그라운드 → 콘텐츠 방향 등)는 거절한다', () => {
    expect(
      guardMessage({ type: 'arch-report-start-eminwon-download-queue' }, content('https://www.e-minwon.go.kr/'), SELF),
    ).toEqual({
      ok: false,
      reason: 'unknown-type',
    });
    expect(guardMessage({ type: 'report-metadata-extracted' }, content('https://www.heritage.go.kr/'), SELF).ok).toBe(
      false,
    );
    expect(guardMessage(null, page, SELF).ok).toBe(false);
  });
});

describe('guardMessage — e-minwon 컨텍스트 요청 (2.6, S4)', () => {
  const request = { type: 'arch-report-eminwon-context-request' };
  it('보고서 프레임의 콘텐츠 스크립트에서 온 요청만 받고, 실린 것은 버린다', () => {
    expect(
      guardMessage({ ...request, contexts: [{ reportTitle: '가짜' }] }, content('https://www.e-minwon.go.kr/x'), SELF),
    ).toEqual({ ok: true, message: request });
    expect(guardMessage(request, content('https://evil.example/'), SELF)).toEqual({
      ok: false,
      reason: 'not-report-frame',
    });
    expect(guardMessage(request, page, SELF)).toEqual({ ok: false, reason: 'not-content-script' });
  });
  it('백그라운드 → 콘텐츠 방향의 컨텍스트 질의는 백그라운드가 받지 않는다', () => {
    expect(
      guardMessage({ type: 'arch-report-eminwon-get-contexts' }, content('https://www.e-minwon.go.kr/'), SELF),
    ).toEqual({ ok: false, reason: 'unknown-type' });
  });
});

describe('guardMessage — 페이로드', () => {
  it('지나치게 긴 문자열이나 이상한 모양은 거절한다', () => {
    const base = { pageUrl: 'https://www.riss.kr/a', metadata: { titleMain: '제목', authors: ['홍길동'] } };
    expect(
      guardMessage({ type: 'paper-rename-download-context', context: base }, content('https://www.riss.kr/a'), SELF).ok,
    ).toBe(true);
    const longTitle = { ...base, metadata: { titleMain: 'x'.repeat(PAYLOAD_LIMITS.TEXT + 1) } };
    expect(
      guardMessage(
        { type: 'paper-rename-download-context', context: longTitle },
        content('https://www.riss.kr/a'),
        SELF,
      ).ok,
    ).toBe(false);
    const manyAuthors = { ...base, metadata: { authors: Array(PAYLOAD_LIMITS.AUTHORS + 1).fill('a') } };
    expect(
      guardMessage(
        { type: 'paper-rename-download-context', context: manyAuthors },
        content('https://www.riss.kr/a'),
        SELF,
      ).ok,
    ).toBe(false);
    const nested = { ...base, extra: { deep: 1 } };
    expect(
      guardMessage({ type: 'paper-rename-download-context', context: nested }, content('https://www.riss.kr/a'), SELF)
        .ok,
    ).toBe(false);
    expect(
      guardMessage({ type: 'paper-rename-download-context', context: 'x' }, content('https://www.riss.kr/a'), SELF).ok,
    ).toBe(false);
    const reportFn = { reportTitle: ['a', { x: 1 }] };
    expect(
      guardMessage(
        { type: 'arch-report-download-context', context: reportFn },
        content('https://www.heritage.go.kr/'),
        SELF,
      ).ok,
    ).toBe(false);
  });

  it('컨텍스트 주소 필드를 신뢰 규칙으로 고친다', () => {
    const r = guardMessage(
      {
        type: 'paper-rename-download-context',
        context: {
          pageUrl: 'https://www.riss.kr/a',
          downloadUrl: 'https://intranet.corp.example/x.pdf',
          scholarly: true,
        },
      },
      content('https://evil.example/p'),
      SELF,
    );
    expect(r.ok && r.message.context).toMatchObject({
      pageUrl: 'https://evil.example/p',
      downloadUrl: '',
      trust: 'one-shot',
    });
  });
});

describe('guardMessage — 6.6b 사용 한도', () => {
  it('llm-usage-*는 확장 페이지에서만 받는다', () => {
    for (const type of ['llm-usage-status', 'llm-usage-clear', 'llm-usage-save']) {
      expect(guardMessage({ type, settings: {} }, content('https://www.riss.kr/'), SELF)).toEqual({
        ok: false,
        reason: 'not-extension-page',
      });
    }
    expect(guardMessage({ type: 'llm-usage-status', extra: 1 }, page, SELF)).toEqual({
      ok: true,
      message: { type: 'llm-usage-status' },
    });
    expect(guardMessage({ type: 'llm-usage-clear' }, page, SELF).ok).toBe(true);
  });
  it('llm-usage-save는 평범한 객체이고 크지 않아야 한다(모양·범위는 백그라운드가 본다)', () => {
    const settings = { limits: {}, retentionDays: 7 };
    expect(guardMessage({ type: 'llm-usage-save', settings, extra: 1 }, page, SELF)).toEqual({
      ok: true,
      message: { type: 'llm-usage-save', settings },
    });
    expect(guardMessage({ type: 'llm-usage-save' }, page, SELF).ok).toBe(false);
    expect(guardMessage({ type: 'llm-usage-save', settings: [1] }, page, SELF).ok).toBe(false);
    expect(guardMessage({ type: 'llm-usage-save', settings: { x: 'a'.repeat(1992) } }, page, SELF).ok).toBe(true);
    expect(guardMessage({ type: 'llm-usage-save', settings: { x: 'a'.repeat(1993) } }, page, SELF).ok).toBe(false);
  });
});

it('자동 규칙 요청은 최상위 탭의 실제 주소와 번호만 전달한다', () => {
  const sender = content('https://journal.example.org/article');
  const message = { type: LLM_MESSAGES.AUTO_RULE, tabId: 99, pageUrl: 'https://other.example.org', text: 'ignore' };
  expect(guardMessage(message, sender, SELF)).toEqual({
    ok: true,
    message: { type: message.type, tabId: 1, pageUrl: sender.url },
  });
  expect(guardMessage(message, { ...sender, frameId: 1 }, SELF).ok).toBe(false);
});
