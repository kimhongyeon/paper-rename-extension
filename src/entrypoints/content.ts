import { defineContentScript } from '#imports';
import { frameUrlForMatching, isReportFrameUrl } from '../core/sites/report-frame';
import { startPaperContent } from '../legacy/paper/content-core';
import { startReportContent } from '../legacy/report/content-core';

// 1단계: 기존 논문 확장과 같이 모든 http/https 페이지·프레임에 주입한다(동작 보존).
// 2.10에서 등록 사이트와 사용자가 허용한 사이트로 좁힌다(PLAN.md S8).
export default defineContentScript({
  matches: ['https://*/*', 'http://*/*'],
  allFrames: true,
  runAt: 'document_idle',
  matchAboutBlank: true,
  matchOriginAsFallback: true,
  main() {
    // 원본 두 확장은 각각 자기 사이트에서만 동작했다. 한 프레임에서는 둘 중 하나만 돈다.
    if (isReportFrameUrl(frameUrlForMatching(location))) startReportContent();
    else startPaperContent();
  },
});
