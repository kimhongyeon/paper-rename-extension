import { defineContentScript } from '#imports';
import { browser } from 'wxt/browser';
import { ALLOWED_SITES_WAIT_MS } from '../core/config/timing';
import { startAllowedSites, waitForAllowedSites, type StorageApi } from '../core/sites/allowed-sites';
import { frameUrlForMatching, isReportFrameUrl } from '../core/sites/report-frame';
import { isRegisteredSiteUrl } from '../core/sites/site-policy';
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
