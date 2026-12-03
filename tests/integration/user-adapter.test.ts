// 5.5(PLAN.md 11.6의 2): 학습한 어댑터의 저장·전달. 저장·목록은 확장 화면만, 콘텐츠는 자기 프레임 호스트의 것만 받는다.
// 새로 배우는 것은 등록·허용 사이트에서만, 값은 백그라운드가 다시 검사한다.
import { afterEach, describe, expect, it } from 'vitest';
import { createWorker, type Loose, type Worker } from '../helpers/worker';

const workers: Worker[] = [];
afterEach(() => workers.splice(0).forEach((w) => w.dispose()));
const worker = () => {
  const w = createWorker();
  workers.push(w);
  return w;
};

const PAGE = 'https://www.riss.kr/search/detail/DetailView.do?control_no=A1';
const LEARNED = { fields: { title: [{ selector: 'h3.title' }] }, labels: { 발행기관: 'publisher' } };
const popup = (w: Worker) => ({ id: w.chrome.runtime.id, url: `chrome-extension://${w.chrome.runtime.id}/popup.html` });
const content = (w: Worker, url: string) => ({ id: w.chrome.runtime.id, url, tab: { id: 22, url }, frameId: 0 });

function send(w: Worker, payload: Loose, sender: Loose): Promise<Loose> {
  return new Promise((resolve) => {
    let answered = false;
    let async = false;
    w.chrome.runtime.onMessage.listeners.forEach((fn) => {
      if (fn(payload, sender, (value: Loose) => ((answered = true), resolve(value))) === true) async = true;
    });
    if (!answered && !async) resolve(undefined);
  });
}
const save = (w: Worker, body: Loose) => send(w, { type: 'paper-rename-set-user-adapter', ...body }, popup(w));
const list = (w: Worker) => send(w, { type: 'paper-rename-list-user-adapters' }, popup(w));
const fetchFor = (w: Worker, url: string, claimed?: string) =>
  send(w, { type: 'paper-rename-get-user-adapter', ...(claimed ? { pageUrl: claimed } : {}) }, content(w, url));

describe('학습한 어댑터 저장소(5.5)', () => {
  it('팝업이 저장하면 그 호스트의 콘텐츠 스크립트가 받는다', async () => {
    const w = worker();
    expect(await save(w, { pageUrl: PAGE, adapter: LEARNED })).toEqual({ success: true, host: 'www.riss.kr' });
    expect(await fetchFor(w, 'https://www.riss.kr/other?id=2')).toEqual({
      success: true,
      host: 'www.riss.kr',
      adapter: LEARNED,
    });
    expect((await list(w)).adapters).toMatchObject([{ host: 'www.riss.kr', ...LEARNED }]);
  });

  it('다른 호스트의 콘텐츠 스크립트는 받지 못한다(페이지가 밝힌 주소는 믿지 않는다)', async () => {
    const w = worker();
    await save(w, { pageUrl: PAGE, adapter: LEARNED });
    expect(await fetchFor(w, 'https://www.kci.go.kr/kciportal/x', PAGE)).toMatchObject({ adapter: null });
  });

  it('콘텐츠 스크립트(웹 페이지)는 저장·목록을 할 수 없다', async () => {
    const w = worker();
    expect(
      await send(w, { type: 'paper-rename-set-user-adapter', pageUrl: PAGE, adapter: LEARNED }, content(w, PAGE)),
    ).toBeUndefined();
    expect(await send(w, { type: 'paper-rename-list-user-adapters' }, content(w, PAGE))).toBeUndefined();
    expect((await list(w)).adapters).toEqual([]);
  });

  it('등록·허용 사이트가 아니면 새로 배우지 않는다', async () => {
    const w = worker();
    expect(await save(w, { pageUrl: 'https://blog.example.org/post/1', adapter: LEARNED })).toMatchObject({
      success: false,
      errors: ['not-allowed-site'],
    });
  });

  it('검사에 걸리는 어댑터(정규식·다른 칸·이 페이지에만 맞는 선택자)는 저장하지 않는다', async () => {
    const w = worker();
    for (const adapter of [
      { fields: { title: [{ selector: 'h3', pattern: '(a+)+$' }] } },
      { fields: { title: [{ selector: 'h3' }] }, download: { controls: [{ call: 'x', anyHost: true }] } },
      { fields: { title: [{ selector: '#article-48213' }] } },
    ]) {
      expect((await save(w, { pageUrl: PAGE, adapter })).success).toBe(false);
    }
    expect((await list(w)).adapters).toEqual([]);
  });

  it('옵션 화면은 이미 있는 호스트만 고치거나 지운다', async () => {
    const w = worker();
    expect(await save(w, { host: 'www.riss.kr', adapter: LEARNED })).toMatchObject({ success: false });
    await save(w, { pageUrl: PAGE, adapter: LEARNED });
    const edited = { fields: { title: [{ selector: 'h2.title' }] } };
    expect(await save(w, { host: 'www.riss.kr', adapter: edited })).toMatchObject({ success: true });
    expect((await fetchFor(w, PAGE)).adapter).toEqual(edited);
    expect(await save(w, { host: 'www.riss.kr', adapter: null })).toMatchObject({ success: true });
    expect((await fetchFor(w, PAGE)).adapter).toBeNull();
  });

  it('워커가 다시 떠도 남는다(local)', async () => {
    const w = worker();
    await save(w, { pageUrl: PAGE, adapter: LEARNED });
    const restarted = createWorker({ data: w.data });
    workers.push(restarted);
    expect((await fetchFor(restarted, PAGE)).adapter).toEqual(LEARNED);
  });
});
