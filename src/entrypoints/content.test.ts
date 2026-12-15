// 2.10(PLAN.md S8.2): 콘텐츠 스크립트가 같은 프레임에 여러 번 들어와도 한 번만 시작한다.
import { afterEach, describe, expect, it, vi } from 'vitest';

const startPaperContent = vi.fn();
const startReportContent = vi.fn();
vi.mock('../core/capture/paper-content', () => ({ startPaperContent }));
vi.mock('../core/capture/report-content', () => ({ startReportContent }));

const { default: contentScript, CONTENT_STARTED_MARK } = await import('./content');

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[CONTENT_STARTED_MARK];
  startPaperContent.mockReset();
  startReportContent.mockReset();
});

describe('콘텐츠 스크립트 시작', () => {
  it('두 번 실행돼도 한 번만 시작한다', () => {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
      'https://www.heritage.go.kr/heri/cul/culSelectDetail.do',
    );
    contentScript.main({} as never);
    contentScript.main({} as never);
    expect(startReportContent).toHaveBeenCalledTimes(1);
    expect(startPaperContent).not.toHaveBeenCalled();
  });
});

it.each(['https://www.riss.kr/', 'https://unregistered.example/'])(
  '논문 스크립트를 한 번 시작한다 (%s)',
  async (url) => {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
    contentScript.main({} as never);
    contentScript.main({} as never);
    await vi.waitFor(() => expect(startPaperContent).toHaveBeenCalledOnce());
    expect(startReportContent).not.toHaveBeenCalled();
  },
);
