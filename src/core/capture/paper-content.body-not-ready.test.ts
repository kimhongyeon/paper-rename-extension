import { afterEach, expect, it, vi } from 'vitest';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (!document.body) document.documentElement.append(document.createElement('body'));
});

it('본문이 아직 없으면 자동 분석을 기다리고 본문이 생긴 뒤 다시 시도한다', () => {
  vi.useFakeTimers();
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?artiId=1',
  );
  document.head.replaceChildren();
  document.body.remove();
  const sendMessage = vi.fn((_message: unknown, callback?: () => void) => callback?.());
  vi.stubGlobal('chrome', { runtime: { id: 'extension', sendMessage, onMessage: { addListener() {} } } });
  expect(() => {
    startPaperContent();
    vi.advanceTimersByTime(1500);
  }).not.toThrow();
  expect(sendMessage.mock.calls.map(([message]) => message)).not.toContainEqual(
    expect.objectContaining({ type: 'llm-auto-extract' }),
  );
  const body = document.createElement('body');
  body.textContent = '백제 토기의 제작 기법에 관한 논문 본문';
  document.documentElement.append(body);
  vi.advanceTimersByTime(2500);
  expect(sendMessage.mock.calls.map(([message]) => message)).toContainEqual(
    expect.objectContaining({ type: 'llm-auto-extract', text: '백제 토기의 제작 기법에 관한 논문 본문' }),
  );
});
