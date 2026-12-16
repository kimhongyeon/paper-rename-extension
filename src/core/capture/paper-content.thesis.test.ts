import { afterEach, expect, it, vi } from 'vitest';
import { PAPER_MESSAGES } from '../messaging/messages';
import { startPaperContent } from './paper-content';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('RISS 학위논문은 유일한 UCI 자료 번호와 상세 주소를 팝업에 전달한다', () => {
  vi.useFakeTimers();
  const url = 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=A1';
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  const title = document.createElement('meta');
  title.name = 'citation_title';
  title.content = '백제 토기 연구';
  document.head.replaceChildren(title);
  const parsed = new DOMParser().parseFromString(
    '<ul><li><span class="strong">UCI 식별코드</span><div>I804:11035-000000033819</div></li></ul>',
    'text/html',
  );
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
  type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => void;
  let listener!: Listener;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension',
      sendMessage: (_message: unknown, callback?: () => void) => callback?.(),
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
    },
  });
  startPaperContent();
  const reply = vi.fn();
  listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, reply);
  expect(reply).toHaveBeenLastCalledWith(
    expect.objectContaining({ success: true, academic: true, thesisId: '000000033819', detailUrl: url }),
  );
  document.querySelector('ul')!.append(document.querySelector('li')!.cloneNode(true));
  listener({ type: PAPER_MESSAGES.GET_PAGE_INFO }, {}, reply);
  expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ thesisId: undefined, detailUrl: url }));
});
