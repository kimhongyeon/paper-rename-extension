// 5.5: 콘텐츠 스크립트는 자기 호스트의 학습한 어댑터를 백그라운드에서 받아 쓴다. 허용 사이트는 서지 근거가 있어야
// 논문 페이지로 보는데(2.10), 학습한 어댑터가 쓸 만한 제목을 읽으면 그것을 근거로 본다.
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPaperContent } from '../../../src/core/capture/paper-content';
import { setAllowedSites } from '../../../src/core/sites/site-policy';
import { setPageUserAdapter } from '../../../src/core/sites/user-adapter-store';
import type { Loose } from '../../helpers/worker';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setPageUserAdapter('', null);
});

const HOST = 'journal.hanbit.example.org';
const URL_B = `https://${HOST}/article/view?id=90551`;
const LEARNED = {
  fields: {
    title: [{ selector: 'h2.paper-heading' }],
    author: [{ selector: 'ul.writer-list span.writer-name', all: true }],
  },
  labels: { 간행물: 'containerTitle' },
};

function run(adapter: unknown): Loose[] {
  setAllowedSites([{ origin: `https://${HOST}`, kind: 'site' }]);
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(URL_B);
  const parsed = new DOMParser().parseFromString(
    fs.readFileSync('tests/fixtures/learn/journal-b.html', 'utf8'),
    'text/html',
  );
  document.head.replaceChildren(...[...parsed.head.childNodes].map((node) => document.importNode(node, true)));
  document.body.replaceChildren(...[...parsed.body.childNodes].map((node) => document.importNode(node, true)));
  const messages: Loose[] = [];
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext',
      sendMessage(message: Loose, cb?: (response?: unknown) => void) {
        messages.push(message);
        if (message.type === 'paper-rename-get-user-adapter')
          setTimeout(() => cb?.({ success: true, host: HOST, adapter }), 10);
        else cb?.();
      },
      onMessage: { addListener() {} },
    },
  });
  vi.useFakeTimers();
  startPaperContent();
  vi.advanceTimersByTime(5000);
  return messages;
}

describe('콘텐츠 스크립트의 학습한 어댑터(5.5)', () => {
  it('받은 어댑터로 읽은 서지를 담는다', () => {
    const messages = run(LEARNED);
    expect(messages[0]).toEqual({ type: 'paper-rename-get-user-adapter' });
    const contexts = messages.filter((m) => m.type === 'paper-rename-download-context');
    expect(contexts.length).toBeGreaterThan(0);
    expect(contexts.at(-1)?.context.metadata).toMatchObject({
      titleMain: '고려 시대 사찰 기와의 편년 연구',
      authors: ['박지훈'],
      journalName: '한빛사학',
    });
  });

  it('어댑터가 없으면 허용 사이트의 근거 없는 페이지는 담지 않는다(2.10 그대로)', () => {
    const messages = run(null);
    expect(messages.filter((m) => m.type === 'paper-rename-download-context')).toEqual([]);
  });
});
