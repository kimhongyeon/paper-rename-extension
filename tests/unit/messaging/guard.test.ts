import { describe, expect, it } from 'vitest';
import { guardMessage, PAYLOAD_LIMITS } from '../../../src/core/messaging/guard';

const SELF = 'self';
const content = (url: string) => ({ id: SELF, url, tab: { id: 1 }, frameId: 0 });
const page = { id: SELF, url: `chrome-extension://${SELF}/paper-panel.html` };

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
      trust: 'other',
    });
  });
});
