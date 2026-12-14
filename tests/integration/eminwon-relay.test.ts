// 2.6(PLAN.md S4): e-minwon 프레임 간 컨텍스트 공유를 백그라운드가 중계한다.
// 실제 라우팅(관문 → 보고서 백그라운드)과 콘텐츠 스크립트 양쪽을 본다.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorker, type Worker } from '../helpers/worker';
import { startReportContent } from '../../src/core/capture/report-content';

const EMINWON_PAGE = 'https://www.e-minwon.go.kr/ge/ee/getLinkGrndsRptp.do?id=1';
const CHILD_PAGE = 'https://www.heritage.go.kr/upload/frame.html';
type Msg = { type: string; [key: string]: unknown };
const CONTEXT = { source: 'e-minwon', reportTitle: '울산 서하리 유적', pageUrl: EMINWON_PAGE, fileName: 'a.pdf' };

describe('백그라운드 중계', () => {
  let worker: Worker;
  afterEach(() => worker?.dispose());

  function setup(tabMessage?: (payload: Msg, options: unknown) => unknown) {
    const calls: { tabId: number; payload: Msg; options: unknown }[] = [];
    worker = createWorker({
      tabMessage(tabId: number, payload: Msg, options: unknown) {
        calls.push({ tabId, payload, options });
        return tabMessage ? tabMessage(payload, options) : {};
      },
    });
    // 부모(e-minwon) 프레임 0과, e-minwon이라고 주장하지만 주소가 다른 프레임 2가 준비를 알린다.
    worker.message(
      { type: 'arch-report-page-ready', source: 'e-minwon', pageUrl: EMINWON_PAGE },
      { tab: { id: 22 }, frameId: 0, url: EMINWON_PAGE },
    );
    worker.message(
      { type: 'arch-report-page-ready', source: 'e-minwon', pageUrl: 'https://www.heritage.go.kr/other' },
      { tab: { id: 22 }, frameId: 2, url: 'https://www.heritage.go.kr/other' },
    );
    return calls;
  }

  it('자식 프레임의 요청을 e-minwon 주소의 프레임에만 묻고, 받은 컨텍스트를 돌려준다', () => {
    const calls = setup((payload) =>
      payload.type === 'arch-report-eminwon-get-contexts' ? { contexts: [CONTEXT] } : {},
    );
    const response = worker.message(
      { type: 'arch-report-eminwon-context-request' },
      { tab: { id: 22 }, frameId: 1, url: CHILD_PAGE },
    );
    const asked = calls.filter((c) => c.payload.type === 'arch-report-eminwon-get-contexts');
    expect(asked.map((c) => c.options)).toEqual([{ frameId: 0 }]);
    expect(response).toEqual({ contexts: [CONTEXT] });
  });

  it('응답 컨텍스트 중 모양이 이상한 것은 버린다', () => {
    setup(() => ({ contexts: [CONTEXT, { reportTitle: { nested: 1 } }, 'x', { reportTitle: 'a'.repeat(5000) }] }));
    const response = worker.message(
      { type: 'arch-report-eminwon-context-request' },
      { tab: { id: 22 }, frameId: 1, url: CHILD_PAGE },
    );
    expect(response).toEqual({ contexts: [CONTEXT] });
  });

  it('보고서 프레임이 아닌 곳의 요청은 관문에서 막힌다', () => {
    const calls = setup(() => ({ contexts: [CONTEXT] }));
    const response = worker.message(
      { type: 'arch-report-eminwon-context-request' },
      { tab: { id: 22 }, frameId: 1, url: 'https://evil.example/' },
    );
    expect(response).toBeUndefined();
    expect(calls.filter((c) => c.payload.type === 'arch-report-eminwon-get-contexts')).toEqual([]);
  });

  it('물어볼 e-minwon 프레임이 없으면 빈 목록을 돌려준다', () => {
    worker = createWorker();
    const response = worker.message(
      { type: 'arch-report-eminwon-context-request' },
      { tab: { id: 22 }, frameId: 1, url: CHILD_PAGE },
    );
    expect(response).toEqual({ contexts: [] });
  });
});

describe('콘텐츠 스크립트', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function startIn(url: string, { child = false, response }: { child?: boolean; response?: unknown } = {}) {
    (window as unknown as { happyDOM: { setURL(next: string): void } }).happyDOM.setURL(url);
    document.head.replaceChildren();
    document.body.replaceChildren();
    document.title = '테스트';
    if (child) vi.stubGlobal('parent', {});
    const sent: Msg[] = [];
    let onMessage: (message: Msg, sender: object, respond: (value: unknown) => void) => void = () => {};
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'self',
        lastError: undefined,
        sendMessage(message: Msg, cb?: (value: unknown) => void) {
          sent.push(message);
          cb?.(message.type === 'arch-report-eminwon-context-request' ? response : undefined);
        },
        onMessage: { addListener: (fn: typeof onMessage) => (onMessage = fn) },
      },
    });
    vi.useFakeTimers();
    startReportContent();
    return { sent, ask: (message: Msg) => new Promise((resolve) => onMessage(message, {}, resolve)) };
  }

  it('자식 프레임은 postMessage 대신 백그라운드에 요청하고, 받은 컨텍스트로 e-minwon 프레임이 된다', () => {
    const { sent } = startIn(CHILD_PAGE, { child: true, response: { contexts: [CONTEXT] } });
    expect(sent.some((m) => m.type === 'arch-report-eminwon-context-request')).toBe(true);
    expect(sent).toContainEqual(
      expect.objectContaining({ type: 'arch-report-page-ready', source: 'e-minwon', pageUrl: EMINWON_PAGE }),
    );
  });

  it('최상위 프레임은 요청하지 않는다', () => {
    const { sent } = startIn(CHILD_PAGE);
    expect(sent.some((m) => m.type === 'arch-report-eminwon-context-request')).toBe(false);
  });

  it('e-minwon이 아닌 프레임은 컨텍스트 질의에 빈 목록으로 답한다', async () => {
    const { ask } = startIn(CHILD_PAGE);
    await expect(ask({ type: 'arch-report-eminwon-get-contexts' })).resolves.toEqual({ contexts: [] });
  });

  it('예전 postMessage 브리지 메시지를 보내도 아무 일도 일어나지 않는다', () => {
    const { sent } = startIn(CHILD_PAGE);
    const before = sent.length;
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'arch-report-eminwon-context-bridge', contexts: [CONTEXT] },
        origin: 'null',
        source: window,
      }),
    );
    expect(sent.length).toBe(before);
  });
});

describe('정적 검사', () => {
  it('소스에 프레임 간 메시지(postMessage, message 리스너)가 남아 있지 않다', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          // Chrome runtime.Port는 프레임 간 window.postMessage와 별개다. 팝업 승인용 두 호출만 구분한다.
          const allowedPortCall = new Map([
            [path.join('src', 'core', 'background', 'auto-access.ts'), 'port.postMessage(current.task);'],
            [
              path.join('src', 'ui', 'popup', 'AutomaticAccess.tsx'),
              "if (!closed) channel.postMessage(accepted ? 'continue' : 'cancel');",
            ],
          ]).get(full);
          const code = fs
            .readFileSync(full, 'utf8')
            .split('\n')
            .filter((line) => line.trim() !== allowedPortCall)
            .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
            .join('\n');
          if (/\.postMessage\s*\(|addEventListener\(\s*['"]message['"]|onmessage\s*=/.test(code)) offenders.push(full);
        }
      }
    };
    walk('src');
    expect(offenders).toEqual([]);
  });
});
