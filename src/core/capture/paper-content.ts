// 논문 페이지의 콘텐츠 스크립트 런타임: 켜짐 확인, 페이지 판정, 서지 모으기, 다운로드 클릭 감지와 정보 전송 (PLAN.md 8.1).
// 원본: legacy-paper/src/content.js → src/legacy/paper/content-core.ts(1단계) → 여기(2.18, 타입을 붙여 옮김).
// 상태 없는 컨트롤 판정과 상세 페이지 가져오기는 core/capture/paper-capture에 있다. 리스너 등록 순서는 그대로 둔다
// (켜짐 확인이 클릭 리스너보다 먼저). 서지 추출은 core/extract/paper-document·result-rows(4.14에 legacy metadata에서 옮김)를 그대로 가져온다.
import { isRissThesis, thesisResourceId } from '../download/riss-viewer';
import { scholarListRowFor } from '../extract/sites/scholar-row';
import { isOutsideDetailPages } from '../sites/adapter-match';
import {
  createPaperControlReader,
  detailUrlFromContainer,
  downloadUrlFromControl,
  fetchSameOriginDocument,
  isRissDetailUrl,
  safeClosest,
} from './paper-capture';
import type { ControlLike } from './paper-capture';
import { LLM_MESSAGES, LLM_PAGE_TEXT_MAX_CHARS, PAPER_MESSAGES } from '../messaging/messages';
import { PAPER_SOURCES } from '../config/sources';
import {
  isAcademicSite,
  isAllowedSiteUrl,
  isKnownAcademicSite,
  looksLikeReportSite,
  sameUrl,
} from '../sites/site-policy';
import { paperFilenameFromUrl } from '../format/file-name-parts';
import { frameDisabled } from '../sites/site-preferences';
import { enabledFrom, gateKeys, touchesGate } from '../config/enabled-gate';
import { extractPaperMetadata } from '../extract/paper-document';
import { blankMetadata, type PaperMetadata as FullPaperMetadata } from '../extract/paper-metadata';
import { parseResultText, parseScholarResultRow, readRissRowFields } from '../extract/sites/result-rows';
import { isUsableTitle, normalizeSpaces } from '../extract/text';
import { extractDcollectionId } from '../match/paper-match';
import { detectSource, isAcademicMainPage, isAcademicListPage, pathSignatureSource } from '../sites/paper-source';
import type { ChromeApi } from '../browser/chrome-api';
import { isScholarlyPage as isScholarlyDocument, singleScholarlyFrame } from '../extract/scholarly';
import { pageUserAdapter, setPageUserAdapter } from '../sites/user-adapter-store';
import { isAnchoredSelector, toSiteAdapter } from '../sites/user-adapter';
import { readAdapterValue } from '../extract/sites/adapter-fields';
import { buildLearnedAdapter, buildOutline, type LearnPicks, type PageOutline } from './learn-outline';

// 2.1: 논문 쪽이 손을 떼는 판단이라 느슨한 판정을 쓴다(PLAN.md S1). 옛 constants.isBlacklistedSite(4.14).
const isBlacklistedSite = looksLikeReportSite;

// 전역 chrome(테스트에서는 가짜 객체)을 부를 때 읽는다. 타입만 붙인다(2.18).
declare const chrome: ChromeApi;

/** 이 파일이 다루는 서지. 컨텍스트에는 빈 서지({})도 담는다. */
type PaperMetadata = Partial<FullPaperMetadata>;

/** 주소의 파일 이름 함수의 모양(core/format/file-name-parts) */
interface PaperFilenameApi {
  filenameFromUrl(url: unknown): string;
}
// 이름으로 가져와 쓰는 함수만 번들에 남게 한다(모듈 객체를 통째로 넘기면 3.4의 새 엔진까지 콘텐츠 스크립트에 들어간다).
const filenameModule: PaperFilenameApi = {
  filenameFromUrl: paperFilenameFromUrl,
};

/** 백그라운드로 보내는 다운로드 정보 */
interface PaperContext {
  metadata: PaperMetadata;
  pageUrl: string;
  scholarly?: boolean;
  downloadUrl: string;
  originalFilename: string;
  source?: string;
  capturedAt: number;
  [key: string]: unknown;
}

export function startPaperContent() {
  // 2.15(PLAN.md S15): 논문 기능이 꺼져 있으면 페이지 정보를 모으지도, 보내지도, 상세 페이지를 가져오지도 않는다.
  // 설정을 읽기 전(null)에 생긴 전송은 읽은 뒤 켜져 있을 때만 보낸다. 저장소를 못 쓰는 환경이면 켜진 것으로 본다.
  let paperEnabled: boolean | null = null;
  const waitingForSettings: Array<() => void> = [];
  // 3.10: 통합 설정의 enabled.paper(없으면 옛 키)를 본다(core/config/enabled-gate).
  function applyPaperSettings(items: Record<string, unknown> | undefined) {
    const wasDisabled = paperEnabled === false;
    paperEnabled = enabledFrom(items, 'paper') && !frameDisabled(items);
    const queued = waitingForSettings.splice(0);
    if (paperEnabled) queued.forEach((fn) => fn());
    if (wasDisabled && paperEnabled) {
      initialFingerprint = '';
      if (isAcademicSite(pageUrl())) loadUserAdapter(sendInitialContext);
      sendInitialContext();
      requestAutoExtract();
    }
  }
  function whenPaperEnabled(fn: () => void) {
    if (paperEnabled === null) {
      waitingForSettings.push(fn);
      return;
    }
    if (paperEnabled) fn();
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync && chrome.storage.sync.get) {
      const readGate = () =>
        chrome.storage.sync.get(gateKeys('paper'), (result) => {
          void (chrome.runtime && chrome.runtime.lastError);
          applyPaperSettings(result as Record<string, unknown> | undefined);
        });
      readGate();
      if (chrome.storage.onChanged && chrome.storage.onChanged.addListener) {
        chrome.storage.onChanged.addListener((changes, areaName) => {
          if (areaName === 'sync' && touchesGate(changes, 'paper')) readGate();
        });
      }
    } else {
      applyPaperSettings(undefined);
    }
  } catch (_error) {
    applyPaperSettings(undefined);
  }

  function currentTitleText() {
    return (document.title || '').toLowerCase();
  }
  // 원문 뷰어/미리보기 창. KCI의 "원문 미리보기"는 ciSereArtiOrteView.kci, DBpia는 pdfView 등
  // 사이트마다 이름이 달라 넓게 잡는다. 뷰어 판정은 "부모(opener) 문서의 서지를 쓸지"에만 쓰인다.
  function checkIsViewerPage() {
    const title = currentTitleText();
    return (
      /viewer/i.test(location.hostname) ||
      /viewer|originalView|popOriginal|viewOriginal|OrteView|PreView|pdfView|pdf_view|fileView|docView|streamdocs|ebook/i.test(
        location.pathname,
      ) ||
      /원문보기|원문\s*보기|원문\s*미리보기|미리\s*보기|original\s*view|pdf\s*view/i.test(title)
    );
  }
  // 쿼리 파라미터(sessionId=, returnUrl=/login 등)까지 검사하면 논문 상세 페이지까지
  // 차단되므로 경로(pathname)만 본다.
  // 지연 평가한다. 비밀번호 입력창 검사와 innerText 읽기는 강제 레이아웃을 유발하는데,
  // 이 값은 실제로 서지 정보를 추출할 때만 필요하다.
  let loginPageCache: boolean | null = null;
  function isLoginPage() {
    if (loginPageCache !== null) {
      return loginPageCache;
    }
    const title = currentTitleText();
    loginPageCache =
      /login|signin|oauth|authorize|register/i.test(location.pathname) ||
      /^(로그인|인증|login|signin)$/i.test(title) ||
      /(?:로그인\s*페이지|도서관\s*로그인|library\s*login)/i.test(title) ||
      // 비밀번호 입력창이 있어도 본문이 거의 없는(로그인 전용) 화면일 때만
      // 로그인 페이지로 본다. 논문 사이트는 헤더에 로그인 위젯을 두는 경우가 많다.
      (document.querySelector &&
        document.querySelector('input[type="password"]') !== null &&
        document.body &&
        (document.body.innerText || '').trim().length < 400);
    return loginPageCache;
  }
  function pageUrl() {
    if (/^about:(?:blank|srcdoc)/i.test(location.href)) {
      try {
        if (window.parent !== window && /^https?:/i.test(window.parent.location.href))
          return window.parent.location.href;
      } catch (_error) {
        // 부모가 다른 출처면 주소를 읽을 수 없다. 아래의 referrer로 넘어간다.
      }
      return document.referrer || location.href;
    }
    return location.href;
  }

  function isScholarlyPage() {
    const url = pageUrl();
    if (isBlacklistedSite(url)) return false;
    return (
      // 2.10: 사용자가 허용한 일반 사이트는 서지 근거가 있어야 한다(isKnownAcademicSite는 그것을 넣지 않는다).
      isKnownAcademicSite(url) ||
      isScholarlyDocument(document) ||
      // 원 주소를 남기지 않는 학교 프록시: 학술 DB 고유의 경로 모양으로 알아본다.
      Boolean(pathSignatureSource(url)) ||
      // 같은 출처의 부모 창이 논문 페이지인 뷰어 팝업.
      Boolean(checkIsViewerPage() && openerDocument()) ||
      // 5.5: 사용자가 이 사이트를 학습시켰고, 그 어댑터가 이 페이지에서 쓸 만한 제목을 읽는다.
      learnedTitleFound(url)
    );
  }

  // 5.5: 학습한 규칙을 허용 사이트의 논문 근거로 칠 때는 좁게 본다(2.10: 허용만으로 사이트의 아무 페이지나 논문이 되지 않는다).
  // 표지(클래스·id·속성)가 있는 제목 규칙이나 표 라벨이 쓸 만한 제목을 읽고, 저자·연도·학술지·발행기관 중 하나도 읽혀야 한다.
  function learnedTitleFound(url: string, adapter = pageUserAdapter(url)) {
    if (!adapter) return false;
    const anchored = {
      ...adapter,
      fields: { title: (adapter.fields?.title ?? []).filter((rule) => isAnchoredSelector(rule.selector)) },
    };
    if (!isUsableTitle(readAdapterValue(document, anchored, 'title', true))) return false;
    return (['author', 'year', 'containerTitle', 'publisher'] as const).some((field) =>
      Boolean(readAdapterValue(document, adapter, field, true)),
    );
  }

  // 같은 출처라서 읽을 수 있는 부모(opener) 창의 문서. 뷰어 팝업에서 서지를 가져올 때 쓴다.
  function openerDocument() {
    try {
      const opener = window.opener;
      if (!opener || opener === window || opener.closed) return null;
      const doc = opener.document;
      if (!doc || !doc.documentElement) return null;
      const openerUrl = opener.location.href;
      if (isBlacklistedSite(openerUrl)) return null;
      if (!(isKnownAcademicSite(openerUrl) || isScholarlyDocument(doc) || pathSignatureSource(openerUrl))) {
        return null;
      }
      return { doc, url: openerUrl };
    } catch (_error) {
      return null; // 다른 출처면 읽을 수 없다. 이 경우는 백그라운드의 탭 계보가 처리한다.
    }
  }

  function citationPdfUrl(doc = document) {
    const element = doc.querySelector('meta[name="citation_pdf_url" i]');
    const value = element && element.getAttribute('content');
    if (!value) return '';
    try {
      return new URL(value, doc.baseURI || pageUrl()).href;
    } catch (_error) {
      return '';
    }
  }

  let lastMetadata: PaperMetadata | null = null;
  // 한 번의 클릭에서 pointerdown → click 순으로 두 번 발화하는 문제를 막는 debounce 간격
  const CONTEXT_SEND_DEBOUNCE_MS = 300;
  let lastContextSentAt = 0;
  let lastSentDownloadUrl = '';
  let runtimeInvalidated = false;

  // 다운로드 컨트롤 판정과 파일명 읽기(core/capture/paper-capture)
  const { isLikelyDownloadControl, originalFilenameFromControl } = createPaperControlReader({
    normalizeSpaces: (value) => normalizeSpaces(value),
    filenameFromUrl: (value) => filenameModule.filenameFromUrl(value),
  });

  function getCurrentMetadata() {
    try {
      const docToExtract = document;
      let urlToExtract = pageUrl();

      if (isBlacklistedSite(urlToExtract)) {
        return lastMetadata || blankMetadata(detectSource(urlToExtract), urlToExtract);
      }

      let extracted = extractPaperMetadata(docToExtract, urlToExtract);
      // 뷰어 팝업은 문서 자체에 서지가 없다(제목이 사이트 이름뿐). 부모 창의 논문 정보를 쓴다.
      if (checkIsViewerPage() && !(extracted && extracted.titleMain && isUsableTitle(extracted.titleMain))) {
        const opener = openerDocument();
        if (opener) {
          const fromOpener = extractPaperMetadata(opener.doc, opener.url);
          if (fromOpener && fromOpener.titleMain) {
            extracted = fromOpener;
            urlToExtract = opener.url;
          }
        }
      }
      const isExtractedValid =
        extracted &&
        (extracted.titleMain ||
          (extracted.authors as unknown[]).length ||
          extracted.journalName ||
          extracted.publisher ||
          extracted.year ||
          extracted.pageFirst ||
          (!lastMetadata && typeof extracted.doi === 'string' && extracted.doi.trim()));
      if (isExtractedValid) {
        lastMetadata = extracted;
      }
    } catch (error) {
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[paper-rename] metadata extraction failed', error);
      }
    }
    return lastMetadata || blankMetadata(detectSource(location.href), location.href);
  }

  function hasUsefulMetadata(metadata: PaperMetadata): boolean {
    const authors = Array.isArray(metadata.authors) ? metadata.authors : [];
    return Boolean(
      metadata.titleMain ||
      authors.length ||
      metadata.journalName ||
      metadata.publisher ||
      metadata.year ||
      metadata.pageFirst,
    );
  }

  // RISS 검색 결과 "목록"인가. 상세 화면(/search/detail/DetailView.do)도 경로에 /search/가 들어가므로
  // 예전처럼 /search/만 보면 상세 화면에서 버튼 주변 글자를 제목으로 잘못 썼다.
  function isRissSearchPage(metadata: PaperMetadata): boolean {
    return (
      metadata.source === PAPER_SOURCES.RISS &&
      isAcademicListPage(pageUrl(), metadata.source) &&
      !/\/search\/detail\//i.test(location.pathname)
    );
  }

  function isGenericPageMetadata(metadata: PaperMetadata): boolean {
    const title = normalizeSpaces(metadata.titleMain);
    const authors = Array.isArray(metadata.authors) ? metadata.authors : [];
    const hasPaperIdentity = Boolean(
      title || authors.length || metadata.journalName || metadata.publisher || metadata.pageFirst,
    );
    return Boolean(
      metadata.source === PAPER_SOURCES.DCOLLECTION &&
      (!hasPaperIdentity ||
        /(?:dCollection\s*디지털\s*학술정보\s*유통시스템|디지털\s*학술정보\s*유통시스템)/i.test(title)),
    );
  }

  function shouldUseScopedMetadata(current: PaperMetadata, scoped: PaperMetadata): boolean {
    if (!hasUsefulMetadata(scoped)) {
      return false;
    }
    // 버튼 주변에서 읽은 글자에 쓸 만한 제목이 없으면(버튼 문구뿐이면) 쓰지 않는다.
    if (!scoped.titleMain || !isUsableTitle(scoped.titleMain)) {
      return false;
    }
    if (!hasUsefulMetadata(current)) {
      return true;
    }
    if (isGenericPageMetadata(current)) {
      return true;
    }
    if (isRissSearchPage(current)) {
      return true;
    }
    return false;
  }

  function nearbyContainer(control: ControlLike | null | undefined): ControlLike | null {
    if (!control || !control.closest) {
      return null;
    }
    const selectors = [
      '.gs_r',
      '.item',
      '.listCont',
      '.cont',
      '.box',
      '.card',
      'article',
      'tr',
      'dl',
      'li',
      'section',
      '.srchResultListW',
      '.search-result',
      '.result-list',
      '.result',
      "[class*='result']",
    ];
    for (const selector of selectors) {
      const found = safeClosest(control, selector);
      if (
        found &&
        found.textContent &&
        found.textContent.length >= Math.max((control.textContent || '').length + 20, 40)
      ) {
        return found;
      }
    }
    return control;
  }

  function metadataFromControl(
    control: ControlLike | null | undefined,
    knownContainer?: ControlLike | null,
  ): PaperMetadata {
    // Google 학술검색: 결과 한 줄 단위로 제목·저자·학술지를 읽는다.
    // 4.8: 결과 행 모듈(scholar-row)을 쓰는 사이트인지는 호스트 정규식 대신 사이트 어댑터의 listRow로 정한다.
    const listRow = scholarListRowFor(location.href);
    if (listRow) {
      const row = safeClosest(control, listRow.row);
      const parsed = row ? parseScholarResultRow(row as Element, location.href, listRow) : null;
      if (parsed && parsed.titleMain) return parsed;
    }
    const current = getCurrentMetadata();
    // 4.9: 상세 화면 규칙을 적은 사이트(리서치게이트)의 상세 아닌 화면은 클릭한 줄의 글자로 서지를 짓지 않는다
    // (프로필·검색 화면의 다른 논문 다운로드에 엉뚱한 이름이 붙지 않게, 이름을 바꾸지 않는다).
    if (isOutsideDetailPages(pageUrl())) return current;
    const container = knownContainer || nearbyContainer(control);
    const text = container
      ? (container as ControlLike & { innerText?: string }).innerText || container.textContent || ''
      : '';
    const scoped = parseResultText(text, current.source || detectSource(location.href), location.href);
    if (scoped.source === PAPER_SOURCES.RISS && typeof container?.querySelector === 'function') {
      Object.assign(scoped, readRissRowFields(container as Element));
    }
    if (shouldUseScopedMetadata(current, scoped)) {
      // 검색 화면 전체의 저자·기관이 클릭한 결과의 빈 칸에 섞이지 않게 한다.
      if (isRissSearchPage(current)) return { ...current, ...scoped };
      return Object.assign(
        {},
        current,
        Object.fromEntries(
          Object.entries(scoped).filter(([, value]) => (Array.isArray(value) ? value.length > 0 : Boolean(value))),
        ),
      );
    }
    return current;
  }

  function mergeMetadata(base: PaperMetadata, extra: PaperMetadata): PaperMetadata {
    const next: PaperMetadata = { ...base };
    Object.entries(extra).forEach(([key, value]) => {
      if (key === 'authors') {
        if (Array.isArray(value) && value.length) {
          next.authors = value;
        }
        return;
      }
      if (value) {
        next[key] = value;
      }
    });
    return next;
  }

  function markRuntimeInvalidated(error: unknown) {
    const errorMessage = error ? (error as { message?: string }).message : undefined;
    const message = errorMessage ? errorMessage : String(error || '');
    if (/Extension context invalidated|context invalidated/i.test(message)) {
      runtimeInvalidated = true;
    }
  }

  function consumeRuntimeLastError() {
    try {
      void chrome.runtime.lastError;
    } catch (error) {
      markRuntimeInvalidated(error);
    }
  }

  function canUseRuntimeMessaging() {
    return (
      !runtimeInvalidated &&
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.sendMessage === 'function'
    );
  }

  function sendContext(context: PaperContext) {
    whenPaperEnabled(() => sendContextNow(context));
  }

  function sendContextNow(context: PaperContext) {
    if (!canUseRuntimeMessaging()) {
      return;
    }
    try {
      chrome.runtime.sendMessage(
        {
          type: PAPER_MESSAGES.DOWNLOAD_CONTEXT,
          context,
        },
        consumeRuntimeLastError,
      );
    } catch (error) {
      markRuntimeInvalidated(error);
    }
  }

  function enrichRissContextFromDetail(context: PaperContext, container: ControlLike | null): void {
    if (!context || context.source !== PAPER_SOURCES.RISS || !/\/search\//i.test(location.pathname)) {
      return;
    }
    const detailUrl = detailUrlFromContainer(container);
    if (!detailUrl || !isRissDetailUrl(detailUrl)) {
      return;
    }
    fetchSameOriginDocument(detailUrl).then((doc) => {
      if (!doc) return;
      const detailMetadata = extractPaperMetadata(doc, detailUrl);
      if (!hasUsefulMetadata(detailMetadata)) return;
      sendContext(
        Object.assign({}, context, {
          metadata: mergeMetadata(context.metadata, detailMetadata),
          pageUrl: detailUrl,
          capturedAt: Date.now(),
        }),
      );
    });
  }

  // dCollection 목록·검색 화면에서 원문 PDF를 누르면 그 항목의 상세 페이지를 같은 출처로 가져와 서지를 보낸다.
  // 원본은 다운로드가 시작된 뒤 서비스 워커가 했다(PLAN.md S3에서 옮김).
  function enrichDcollectionContextFromDetail(context: Partial<PaperContext>, downloadUrl: string): void {
    if (!/dcollection/i.test(location.hostname) || /^viewer\.dcollection\.net$/i.test(location.hostname)) return;
    const itemId = extractDcollectionId(downloadUrl);
    if (!itemId) return;
    const detailUrl = `${location.origin}/srch/srchDetail/${itemId}`;
    if (sameUrl(detailUrl, location.href)) return; // 상세 페이지에서는 이미 페이지 정보를 보냈다.
    fetchSameOriginDocument(detailUrl).then((doc) => {
      if (!doc) return;
      const detailMetadata = extractPaperMetadata(doc, detailUrl);
      if (!hasUsefulMetadata(detailMetadata)) return;
      sendContext(
        Object.assign({}, context as PaperContext, {
          metadata: Object.assign({}, detailMetadata, {
            originalFilename:
              detailMetadata.originalFilename || (context.metadata && context.metadata.originalFilename) || '',
          }),
          pageUrl: detailUrl,
          downloadUrl,
          source: PAPER_SOURCES.DCOLLECTION,
          capturedAt: Date.now(),
        }),
      );
    });
  }

  function sendDownloadContext(control: ControlLike) {
    if (!canUseRuntimeMessaging() || !isScholarlyPage()) {
      return;
    }
    const downloadUrl = downloadUrlFromControl(control);
    // debounce: pointerdown → click 연속 발화 시 중복 전송 방지.
    // 단, pointerdown 시점에 비어 있던 downloadUrl이 click 시점에 동적으로 채워졌다면 갱신 전송한다.
    const now = Date.now();
    if (now - lastContextSentAt < CONTEXT_SEND_DEBOUNCE_MS && (!downloadUrl || downloadUrl === lastSentDownloadUrl)) {
      return;
    }
    const container = nearbyContainer(control);
    const metadata = metadataFromControl(control, container);
    // 요소를 읽는 동안 보고서 페이지로 이동했다면 이전 논문의 정보도 보내지 않는다.
    if (isBlacklistedSite(pageUrl())) return;
    if (!hasUsefulMetadata(metadata)) {
      // 목록 화면처럼 버튼 주변에 서지가 없어도 dCollection 항목이면 상세 페이지에서 가져온다.
      enrichDcollectionContextFromDetail(
        {
          metadata: {},
          scholarly: isScholarlyPage(),
          originalFilename: originalFilenameFromControl(control, downloadUrl),
        },
        downloadUrl,
      );
      return;
    }
    lastContextSentAt = now;
    lastSentDownloadUrl = downloadUrl;
    const context = {
      metadata: Object.assign({}, metadata, {
        originalFilename: metadata.originalFilename || originalFilenameFromControl(control, downloadUrl),
      }),
      pageUrl: pageUrl(),
      scholarly: isScholarlyPage(),
      downloadUrl,
      originalFilename: originalFilenameFromControl(control, downloadUrl),
      source: metadata.source,
      capturedAt: Date.now(),
      ...(isRissSearchPage(metadata) && isRissThesis(detailUrlFromContainer(container))
        ? { rissThesisDetailUrl: detailUrlFromContainer(container) }
        : {}),
    };
    sendContext(context);
    enrichRissContextFromDetail(context, container);
    enrichDcollectionContextFromDetail(context, downloadUrl);
  }

  function handlePossibleDownload(event: Event) {
    if (paperEnabled === false) {
      return;
    }
    if (isBlacklistedSite(pageUrl())) {
      return;
    }
    const control = safeClosest(
      event.target,
      "a, button, input, select, option, [role='button'], [tabindex], [onclick], [data-url], [data-href], [data-file], [class*='down'], [class*='file'], [class*='full']",
    );
    if (!isLikelyDownloadControl(control)) {
      return;
    }
    sendDownloadContext(control as ControlLike);
  }

  function handleKeyboard(event: KeyboardEvent) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    handlePossibleDownload(event);
  }

  let learnOutline: PageOutline | null = null;
  let learnOutlineId = 0;
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message && (message as { type?: unknown }).type === PAPER_MESSAGES.GET_PAGE_TEXT) {
          // 5.4: 팝업의 "AI로 서지 추정"이 쓸 글. LLM은 팝업·백그라운드가 부른다.
          const body = document.body as HTMLElement | null;
          const text = String((body && (body.innerText || body.textContent)) || '').slice(0, LLM_PAGE_TEXT_MAX_CHARS);
          sendResponse({ success: Boolean(text.trim()), text });
          return true;
        }
        if (message && (message as { type?: unknown }).type === PAPER_MESSAGES.GET_PAGE_OUTLINE) {
          // 5.5: "이 사이트 학습". 개요의 번호 → 요소는 여기 둔다(모델은 번호만 고른다).
          const autoUrl = (message as { autoUrl?: string }).autoUrl;
          if (autoUrl && (autoUrl !== pageUrl() || !ruleCandidate())) {
            sendResponse({ success: false });
            return true;
          }
          learnOutline = buildOutline(document);
          learnOutlineId += 1;
          sendResponse({
            success: learnOutline.elements.length > 0,
            outlineId: learnOutlineId,
            outline: learnOutline.text,
          });
          return true;
        }
        if (message && (message as { type?: unknown }).type === PAPER_MESSAGES.BUILD_LEARNED_ADAPTER) {
          const { outlineId, picks } = message as { outlineId?: unknown; picks?: unknown };
          if (!learnOutline || outlineId !== learnOutlineId || !picks || typeof picks !== 'object') {
            sendResponse({ success: false, reason: 'stale' });
            return true;
          }
          const built = buildLearnedAdapter(document, learnOutline, picks as LearnPicks);
          const autoUrl = (message as { autoUrl?: string }).autoUrl;
          if (
            autoUrl &&
            built.ok &&
            (autoUrl !== pageUrl() ||
              !ruleCandidate() ||
              !learnedTitleFound(autoUrl, toSiteAdapter(location.hostname, built.adapter)))
          ) {
            sendResponse({ success: false, reason: 'nothing-found' });
            return true;
          }
          sendResponse(
            built.ok
              ? { success: true, adapter: built.adapter, preview: built.preview }
              : { success: false, reason: built.reason },
          );
          return true;
        }
        if (message && (message as { type?: unknown }).type === PAPER_MESSAGES.USER_ADAPTER_CHANGED) {
          // 5.5: 팝업에서 이 사이트를 학습시켰거나 지웠다. 다시 받아 페이지 정보를 새로 담는다.
          loadUserAdapter(() => {
            initialFingerprint = '';
            sendInitialContext();
          });
          return false;
        }
        if (!message || (message as { type?: unknown }).type !== PAPER_MESSAGES.GET_PAGE_INFO) {
          return false;
        }
        try {
          const academic = isScholarlyPage();
          const url = pageUrl();
          // activeTab의 최상위 문서에 서지가 없을 때만 읽는다. 프레임에 스크립트를 넣거나 권한을 추가하지 않는다.
          const child =
            !academic && window.top === window && !isBlacklistedSite(url) && !isLoginPage()
              ? singleScholarlyFrame(document)
              : null;
          const metadata = academic ? getCurrentMetadata() : child ? extractPaperMetadata(child, url) : null;
          if (child && metadata?.titleMain && isUsableTitle(metadata.titleMain)) {
            sendContext({
              metadata,
              pageUrl: url,
              scholarly: true,
              downloadUrl: citationPdfUrl(child),
              originalFilename: '',
              source: metadata.source,
              capturedAt: Date.now(),
            });
          }
          sendResponse({
            success: true,
            academic: academic || !!child,
            metadata,
            ...(academic && isRissThesis(url) ? { thesisId: thesisResourceId(document), detailUrl: url } : {}),
          });
        } catch (error) {
          sendResponse({
            success: false,
            error:
              error && (error as { message?: string }).message ? (error as { message: string }).message : String(error),
          });
        }
        return true;
      });
    }
  } catch (error) {
    markRuntimeInvalidated(error);
  }

  // URLs are not tied to a specific school. Unknown proxy hosts require actual
  // scholarly metadata before any click listeners or context collection start.
  let listening = false;
  let softNavWatching = false;

  // 페이지를 새로 읽지 않고 주소만 바꾸는 사이트(SPA)에서도 지금 보이는 논문을 다시 담는다.
  // 비학술 일반 웹페이지에는 타이머를 띄우지 않고, 학술 페이지로 활성화된 경우에만 감시한다.
  function startSoftNavigationWatch() {
    if (softNavWatching || typeof window === 'undefined') return;
    softNavWatching = true;
    let lastHref = location.href;
    let lastTitle = document.title;
    const checkForSoftNavigation = () => {
      if (location.href === lastHref && document.title === lastTitle) return;
      lastHref = location.href;
      lastTitle = document.title;
      lastMetadata = null;
      loginPageCache = null;
      setTimeout(requestAutoExtract, 1500);
      [300, 1500].forEach((delay) => setTimeout(sendInitialContext, delay));
    };
    try {
      if (window.navigation && typeof window.navigation.addEventListener === 'function') {
        window.navigation.addEventListener('navigatesuccess', checkForSoftNavigation);
      }
    } catch (_error) {
      // Navigation API가 없거나 막힌 브라우저: popstate와 주기 확인만 쓴다.
    }
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('popstate', checkForSoftNavigation);
    }
    if (window === window.top && typeof setInterval === 'function' && typeof clearInterval === 'function') {
      let softChecks = 0;
      const softTimer = setInterval(() => {
        softChecks += 1;
        if (softChecks > 120 || runtimeInvalidated) clearInterval(softTimer);
        checkForSoftNavigation();
      }, 2000);
    }
  }

  function activate() {
    if (!isScholarlyPage() || isLoginPage()) return false;
    if (!listening) {
      listening = true;
      document.addEventListener('pointerdown', handlePossibleDownload, true);
      document.addEventListener('click', handlePossibleDownload, true);
      document.addEventListener('change', handlePossibleDownload, true);
      document.addEventListener('keydown', handleKeyboard, true);
      startSoftNavigationWatch();
    }
    return true;
  }

  let initialFingerprint = '';
  function sendInitialContext() {
    if (!paperEnabled || !activate()) {
      return;
    }
    const metadata = getCurrentMetadata();
    // 목록(검색 결과) 화면은 한 페이지에 논문이 여럿이라 페이지 단위로 담지 않는다(클릭한 행만 담는다).
    // 예전에는 주소에 search/srch가 들어가면 모두 목록으로 봤는데, KCI 상세(ciSereArticleSearch/...)와
    // ScienceON 상세(srch/selectPORSrchArticle.do)까지 걸려 상세페이지 정보가 미리 담기지 않았다.
    const listPage = isAcademicListPage(pageUrl(), metadata.source);
    if (
      hasUsefulMetadata(metadata) &&
      metadata.titleMain &&
      !isGenericPageMetadata(metadata) &&
      !isRissSearchPage(metadata) &&
      !listPage
    ) {
      const context = {
        metadata,
        pageUrl: pageUrl(),
        scholarly: isScholarlyPage(),
        downloadUrl: citationPdfUrl(),
        originalFilename: '',
        source: metadata.source,
        capturedAt: Date.now(),
      };
      const fingerprint = JSON.stringify([context.pageUrl, context.downloadUrl, metadata]);
      if (fingerprint === initialFingerprint) return;
      initialFingerprint = fingerprint;
      sendContext(context);
    }
  }

  // 5.4(PLAN.md 11.2, 11.6의 1): 결정론적으로 제목이나 저자를 얻지 못한 상세 페이지는 글을 백그라운드에 넘겨 AI 추정을 맡긴다.
  // LLM은 부르지 않는다(백그라운드가 사이트·화면 종류를 다시 보고 내장 모델로만 돌린다). 페이지마다 한 번, 맨 위 프레임에서만.
  // 허용만으로 일반 페이지를 논문으로 취급하지 않는다. 규칙을 저장하기 전까지 다운로드 컨텍스트도 만들지 않는다.
  function ruleCandidate() {
    const url = pageUrl();
    if (
      !paperEnabled ||
      window.top !== window ||
      !isAllowedSiteUrl(url) ||
      isKnownAcademicSite(url) ||
      isBlacklistedSite(url) ||
      pageUserAdapter(url) ||
      isLoginPage() ||
      isAcademicMainPage(url) ||
      isAcademicListPage(url) ||
      /\/(?:search|results?|list|browse)(?:[/.]|$)/i.test(location.pathname) ||
      document.querySelector('input[type=password]') ||
      isScholarlyDocument(document)
    )
      return false;
    const body = document.body;
    if (!body || !body.querySelector('h1,h2,h3,[class*="title" i],th,dt')) return false;
    const metadata = getCurrentMetadata();
    if (isUsableTitle(metadata.titleMain) && metadata.authors?.length && !isGenericPageMetadata(metadata)) return false;
    const text = (body.innerText || body.textContent || '').slice(0, 12000);
    const signals = [
      /초록|요약|\babstract\b/i,
      /간행물|학술지|발행처|권호|\bjournal\b|\bissn\b/i,
      /저자|필자|\bauthors?\b/i,
      /주제어|키워드|\bkeywords?\b/i,
      /10\.\d{4,9}\//,
      /논문|\b(?:paper|article)\b/i,
      /제\s*\d+\s*권|\bvol\.?\s*\d+/i,
    ];
    return signals.filter((pattern) => pattern.test(text)).length >= 2;
  }
  let autoExtractSentFor = '';
  function requestAutoExtract() {
    if (!paperEnabled || window.top !== window || !canUseRuntimeMessaging() || autoExtractSentFor === pageUrl()) return;
    if (ruleCandidate()) {
      autoExtractSentFor = pageUrl();
      startSoftNavigationWatch();
      try {
        chrome.runtime.sendMessage({ type: LLM_MESSAGES.AUTO_RULE }, consumeRuntimeLastError);
      } catch (error) {
        markRuntimeInvalidated(error);
      }
      return;
    }
    if (!activate()) return;
    const metadata = getCurrentMetadata();
    const url = pageUrl();
    const hasAuthors = Array.isArray(metadata.authors) && metadata.authors.length > 0;
    if (metadata.titleMain && hasAuthors) return;
    if (isAcademicListPage(url, metadata.source) || isRissSearchPage(metadata) || !isScholarlyPage()) return;
    const body = document.body as HTMLElement | null;
    const text = String((body && (body.innerText || body.textContent)) || '').slice(0, LLM_PAGE_TEXT_MAX_CHARS);
    if (!text.trim()) return;
    autoExtractSentFor = url;
    try {
      chrome.runtime.sendMessage(
        {
          type: LLM_MESSAGES.AUTO_EXTRACT,
          pageUrl: url,
          doi: typeof metadata.doi === 'string' ? metadata.doi : '',
          title: metadata.titleMain || '',
          text,
        },
        consumeRuntimeLastError,
      );
    } catch (error) {
      markRuntimeInvalidated(error);
    }
  }

  // 5.5(PLAN.md 11.6의 2): 사용자가 학습시킨 이 호스트의 어댑터를 받는다. 저장소는 읽지 않는다(백그라운드가 프레임 주소로
  // 고른다). 받으면 페이지 정보를 다시 담는다(처음 담기 전에 오면 같은 내용이라 한 번만 보낸다).
  // 제목·저자·연도·학술지가 있어도 권·호·쪽 등이 비어 있을 수 있어 등록·허용 사이트에서는 규칙을 한 번 받는다.
  function loadUserAdapter(then?: () => void) {
    if (!canUseRuntimeMessaging()) return;
    try {
      chrome.runtime.sendMessage({ type: PAPER_MESSAGES.GET_USER_ADAPTER }, (response: unknown) => {
        consumeRuntimeLastError();
        const value = response as { host?: unknown; adapter?: unknown } | undefined;
        if (!value || typeof value.host !== 'string') return;
        setPageUserAdapter(value.host, value.adapter ?? null);
        if (then) then();
        else if (value.adapter) sendInitialContext();
      });
    } catch (error) {
      markRuntimeInvalidated(error);
    }
  }

  whenPaperEnabled(() => {
    if (isAcademicSite(pageUrl())) loadUserAdapter();
    if (activate()) getCurrentMetadata();
  });
  [500, 1500, 4000].forEach((delay) => setTimeout(sendInitialContext, delay));
  [1500, 4000].forEach((delay) => setTimeout(requestAutoExtract, delay));
}
