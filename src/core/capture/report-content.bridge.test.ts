import { afterEach, expect, it, vi } from 'vitest';
import { REPORT_MESSAGES } from '../messaging/messages';
import { startReportContent } from './report-content';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  { contexts: null, expected: 0 },
  { contexts: [], expected: 0 },
  { contexts: [null, 'invalid'], expected: 0 },
  {
    contexts: [null, { reportTitle: '왕궁리 보고서', fileTitle: '보고서.pdf' }],
    expected: 1,
    page: 'https://upload.example.org/view',
  },
  {
    contexts: [
      {
        reportTitle: '왕궁리 보고서',
        fileTitle: '보고서.pdf',
        pageUrl: 'https://www.e-minwon.go.kr/report/1',
        source: 'untrusted',
      },
    ],
    expected: 1,
    page: 'https://www.e-minwon.go.kr/report/1',
  },
])('프레임 간 보고서 정보에서 유효한 항목만 수용한다: $contexts', ({ contexts, expected, page }) => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://upload.example.org/view');
  document.head.replaceChildren();
  document.body.replaceChildren();
  vi.stubGlobal('parent', {});
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  const sendMessage = vi.fn((message: { type: string }, callback?: (value?: unknown) => void) => {
    callback?.(message.type === REPORT_MESSAGES.EMINWON_CONTEXT_REQUEST ? { contexts } : undefined);
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'test', sendMessage, onMessage: { addListener: (fn: Listener) => (listener = fn) } },
  });
  startReportContent();
  document.dispatchEvent(new Event('DOMContentLoaded'));
  const reply = vi.fn();
  listener({ type: REPORT_MESSAGES.EMINWON_GET_CONTEXTS }, {}, reply);
  const result = reply.mock.calls[0]?.[0] as { contexts: { reportTitle?: string }[] };
  expect(result.contexts).toHaveLength(expected);
  if (expected)
    expect(result.contexts[0]).toMatchObject({ reportTitle: '왕궁리 보고서', pageUrl: page, source: 'e-minwon' });
});
