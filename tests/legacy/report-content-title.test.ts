// B16(PLAN.md 8절): 표 제목도 페이지 제목도 없는 보고서 페이지에서 첨부 파일 이름으로 제목을 채운다.
// 원본은 page-extractors에 없는 deriveAttachmentTitle을 불러 TypeError로 컨텍스트 생성이 멈췄다.
import { afterEach, expect, it, vi } from 'vitest';
import { startReportContent } from '../../src/core/capture/report-content';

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

// B6(PLAN.md 8절): 팝업은 탭의 모든 프레임에 제목을 묻고 먼저 온 답을 쓴다. 제목이 없는 프레임이 빈 답을 먼저
// 보내면 인용문이 비었다. 이제 줄 정보가 없는 프레임은 답하지 않는다.
function startOnPage(url: string, title: string | null) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  document.head.replaceChildren();
  const body: HTMLElement[] = [];
  if (title) {
    const main = document.createElement('main');
    const heading = document.createElement('h1');
    heading.textContent = title;
    main.append(heading);
    body.push(main);
  }
  document.body.replaceChildren(...body);
  const listeners: Array<(message: unknown, sender: unknown, sendResponse: (value: unknown) => void) => unknown> = [];
  vi.stubGlobal('chrome', {
    runtime: { id: 'test-id', sendMessage() {}, onMessage: { addListener: (fn: never) => listeners.push(fn) } },
    storage: {
      sync: { get: (_key: string, cb: (result: Record<string, unknown>) => void) => cb({}) },
      onChanged: { addListener() {} },
    },
  });
  startReportContent();
  const ask = () => {
    const responses: unknown[] = [];
    listeners.forEach((fn) => fn({ type: 'arch-report-get-title' }, {}, (value) => responses.push(value)));
    return responses;
  };
  return ask;
}

it('a frame without a report title does not answer the popup', () => {
  const ask = startOnPage('https://www.heritage.go.kr/upload/frame.html', null);
  expect(ask()).toEqual([]);
});

it('a frame with a report title answers the popup', () => {
  const ask = startOnPage('https://www.heritage.go.kr/heri/report/view.do?id=2', '울산 서하리 240-1번지 유적');
  expect(ask()).toEqual([{ reportTitle: '울산 서하리 240-1번지 유적' }]);
});

it('국가유산청의 발굴보고서 외부 틀은 제목 응답을 e-minwon 상세 프레임에 맡긴다', () => {
  const ask = startOnPage('https://www.khs.go.kr/html/HtmlPage.do?pg=/seek/svmnctrdlist03.jsp', '국가유산청');
  const frame = document.createElement('iframe');
  frame.srcdoc = '<p></p>';
  frame.src = 'https://www.e-minwon.go.kr/ge/ee/getListEcexmRptp.do';
  document.body.append(frame);
  expect(ask()).toEqual([]);
});
