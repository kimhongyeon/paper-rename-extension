// B16(PLAN.md 8절): 표 제목도 페이지 제목도 없는 보고서 페이지에서 첨부 파일 이름으로 제목을 채운다.
// 원본은 page-extractors에 없는 deriveAttachmentTitle을 불러 TypeError로 컨텍스트 생성이 멈췄다.
import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from '../../src/legacy/report/content-core';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('a report page without any title uses the attachment name as the report title', async () => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.heritage.go.kr/heri/report/view.do?id=1',
  );
  document.head.replaceChildren();
  const link = document.createElement('a');
  link.id = 'dl';
  link.href = '#';
  link.dataset.url = '/upload/report/gyeongju.pdf';
  link.dataset.filename = '경주 월성 발굴조사 보고서.pdf';
  link.textContent = '다운로드';
  const wrapper = document.createElement('div');
  wrapper.append(link);
  document.body.replaceChildren(wrapper);
  document.addEventListener('click', (event) => event.preventDefault());
  const messages: Array<{ type?: string; context?: { reportTitle?: string } }> = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test-id',
      sendMessage(message: { type?: string }, cb?: (response?: unknown) => void) {
        messages.push(message);
        cb?.();
      },
      onMessage: { addListener() {} },
    },
    storage: {
      sync: { get: (_key: string, cb: (result: Record<string, unknown>) => void) => cb({}) },
      onChanged: { addListener() {} },
    },
  });
  startReportContent();
  document.getElementById('dl')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(messages.some((m) => m.context && m.context.reportTitle)).toBe(true));
  const context = messages.find((m) => m.context && m.context.reportTitle)!.context!;
  expect(context.reportTitle).toBe('경주 월성 발굴조사 보고서');
});
