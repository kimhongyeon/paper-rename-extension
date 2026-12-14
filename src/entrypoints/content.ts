import { defineContentScript } from '#imports';
import { browser } from 'wxt/browser';
import { ALLOWED_SITES_WAIT_MS } from '../core/config/timing';
import { startAllowedSites, waitForAllowedSites, type StorageApi } from '../core/sites/allowed-sites';
import { frameUrlForMatching, isReportFrameUrl } from '../core/sites/report-frame';
import { registeredMatchPatterns } from '../core/sites/registry';
import { isRegisteredSiteUrl } from '../core/sites/site-policy';
import { startPaperContent } from '../core/capture/paper-content';
import { startReportContent } from '../core/capture/report-content';

export const CONTENT_STARTED_MARK = '__paperRenameContentStarted';

// 2.10(PLAN.md S8): manifest로는 등록 사이트에만 들어간다. 사용자가 허용한 사이트에는 백그라운드가
// registerContentScripts로 같은 파일을 등록하고(allowed-registration), 미등록 사이트에서 팝업을 열면 한 번 주입한다.
export default defineContentScript({
  matches: registeredMatchPatterns(),
  allFrames: true,
  // 느린 회선에서도 이미지 로드가 끝나기 전에 원문 클릭과 초기 서지를 포착한다.
  runAt: 'document_end',
  matchAboutBlank: true,
  matchOriginAsFallback: true,
  main() {
    // 같은 스크립트가 manifest 등록, 허용 사이트 등록(registerContentScripts), 일회성 주입(executeScript)으로
    // 한 프레임에 여러 번 들어올 수 있다. 셋은 같은 격리 환경을 공유하므로 전역 표식으로 한 번만 시작한다(PLAN.md S8.2).
    const scope = globalThis as typeof globalThis & { [CONTENT_STARTED_MARK]?: boolean };
    if (scope[CONTENT_STARTED_MARK]) return;
    scope[CONTENT_STARTED_MARK] = true;
    const url = frameUrlForMatching(location);
    // 허용 목록(사용자가 허용한 프록시)을 읽기 시작한다. 이후의 판정은 읽힌 목록을 쓴다.
    const allowedSitesReady = startAllowedSites(browser as unknown as StorageApi);
    // 원본 두 확장은 각각 자기 사이트에서만 동작했다. 한 프레임에서는 둘 중 하나만 돈다.
    if (isReportFrameUrl(url)) {
      startReportContent();
      return;
    }
    // 등록 사이트는 허용 목록이 필요 없어 바로 시작한다(기존 시간 그대로). 그 밖에는 목록을 잠깐 기다린다.
    if (isRegisteredSiteUrl(url)) startPaperContent();
    else void waitForAllowedSites(allowedSitesReady, ALLOWED_SITES_WAIT_MS).then(startPaperContent);
  },
});
