// 논문 페이지에서 다운로드 컨트롤을 알아보고 주소·파일명·상세 링크를 읽는다 (PLAN.md 8.1, 2.18).
// src/legacy/paper/content-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// 페이지 상태(마지막 서지, 전송 디바운스, 리스너)는 콘텐츠 스크립트에 남고, 여기에는 상태 없는 판정만 둔다.
// legacy 모듈의 함수(normalizeSpaces, filenameFromUrl)는 deps로 받는다. location·fetch는 부를 때의 전역을 쓴다.
import {
  DETAIL_RESPONSE_MAX_BYTES,
  isHtmlContentType,
  readBoundedText,
  redirectedToOtherOrigin,
} from '../net/bounded-text';

/** 콘텐츠 스크립트가 다루는 요소 모양. 이벤트 대상이 요소가 아닐 수 있어 메서드를 선택으로 둔다. */
export interface ControlLike {
  textContent?: string | null;
  value?: unknown;
  tagName?: string;
  getAttribute?(name: string): string | null;
  querySelectorAll?(selector: string): ArrayLike<ControlLike>;
  querySelector?(selector: string): ControlLike | null;
  closest?(selector: string): ControlLike | null;
}

export interface PaperCaptureDeps {
  normalizeSpaces(value: unknown): string;
  filenameFromUrl(url: unknown): string;
}

const DOWNLOAD_TEXT_PATTERN = /(?:PDF|원문|본문|다운로드|내려받기|파일|Full\s*Text|Download|View\s*PDF)/i;
const DOWNLOAD_SOURCE_PATTERN =
  /(?:pdf|download|down|file|fulltext|original|원문|다운로드|fnFile|fileDown|downloadFile)/i;
const DOWNLOAD_TEXT_PATTERN_EXTRA = /(?:원문|본문|다운로드|내려받기|파일)/i;
const DOWNLOAD_SOURCE_PATTERN_EXTRA = /(?:viewer|view|원문|본문|다운로드|내려받기|파일)/i;

function matchesPattern(pattern: RegExp, extraPattern: RegExp, value: string): boolean {
  return pattern.test(value) || extraPattern.test(value);
}

export function safeClosest(target: unknown, selector: string): ControlLike | null {
  try {
    const element = target as ControlLike | null;
    return element && element.closest ? element.closest(selector) : null;
  } catch (_error) {
    return null;
  }
}

export function absolutizeUrl(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw || /^javascript:/i.test(raw) || raw === '#') {
    return '';
  }
  try {
    return new URL(raw, location.href).href;
  } catch (_error) {
    return raw;
  }
}

export function firstUrlFromJs(source: unknown): string {
  const text = String(source || '');
  const direct = text.match(/https?:\/\/[^'")\s]+/i);
  if (direct) {
    return direct[0];
  }
  const quoted = text.match(/['"]([^'"]*(?:pdf|download|file|down)[^'"]*)['"]/i);
  return quoted ? absolutizeUrl(quoted[1]) : '';
}

export function extractStreamDocsIdFromJs(text: string): string {
  if (!text) {
    return '';
  }
  const explicitMatch = text.match(/(?:streamdocsId|sItemId)[=;:'"]+([A-Za-z0-9_-]+)/i);
  if (explicitMatch) {
    return explicitMatch[1] as string;
  }
  const numberMatch = text.match(/['"](\d{12,20})['"]/);
  if (numberMatch) {
    return numberMatch[1] as string;
  }
  return '';
}

export function downloadUrlFromControl(control: ControlLike | null | undefined): string {
  if (!control || !control.getAttribute) {
    return '';
  }
  const href = control.getAttribute('href') || '';
  const onclick = control.getAttribute('onclick') || '';
  const dataUrl =
    control.getAttribute('data-url') || control.getAttribute('data-href') || control.getAttribute('data-file') || '';

  const directUrl = absolutizeUrl(dataUrl || href);
  if (directUrl) {
    return directUrl;
  }

  const jsText = (href.startsWith('javascript:') ? href : '') + ' ' + onclick;
  const sId = extractStreamDocsIdFromJs(jsText);
  if (sId) {
    return `https://viewer.dcollection.net/originalViewer.jsp?streamdocsId=${sId}`;
  }

  return firstUrlFromJs(onclick);
}

export function detailUrlFromContainer(container: ControlLike | null | undefined): string {
  if (!container || !container.querySelector) {
    return '';
  }
  const link = container.querySelector(
    "a[href*='DetailView.do'], a[href*='detail/DetailView'], a[href*='p_mat_type'], [onclick*='DetailView.do'], [onclick*='p_mat_type']",
  );
  if (!link) {
    return '';
  }
  const getAttribute = link.getAttribute
    ? (name: string) => (link.getAttribute as (n: string) => string | null)(name)
    : () => null;
  const href = getAttribute('href');
  if (href && href !== '#') {
    return absolutizeUrl(href);
  }
  const onclick = getAttribute('onclick') || '';
  const direct = onclick.match(/https?:\/\/[^'")\s]*(?:DetailView\.do|p_mat_type)[^'")\s]*/i);
  if (direct) {
    return direct[0];
  }
  const quoted = onclick.match(/['"]([^'"]*(?:DetailView\.do|p_mat_type)[^'"]*)['"]/i);
  return quoted ? absolutizeUrl(quoted[1]) : '';
}

// RISS 목록 행의 상세 링크는 페이지가 준 값이다. 쿠키를 싣고 가져오므로 상세 화면 주소(…/DetailView.do)만 허용한다
// (같은 출처의 다른 주소, 예를 들어 상태를 바꾸는 주소에 "DetailView.do"를 쿼리로 붙인 링크를 가져오지 않게).
export function isRissDetailUrl(url: unknown): boolean {
  try {
    return /\/DetailView\.do$/i.test(new URL(String(url), location.href).pathname);
  } catch (_error) {
    return false;
  }
}

// 2.4(PLAN.md S3, S10): 상세 페이지를 가져올 때는 같은 출처만, 시간·크기 상한을 두고, 정규식 파서 대신
// DOMParser + extractFromDocument를 쓴다(두 파서의 결과가 RISS·dCollection 픽스처에서 같음을 확인했다).
// 2.11(S10): 응답은 끝까지 메모리에 올리기 전에 크기 상한으로 멈추고(core/net/bounded-text), 리디렉션 끝이 다른 출처이거나
// HTML이 아니면 버린다.
export const DETAIL_FETCH_TIMEOUT_MS = 1800;

export function fetchSameOriginDocument(url: unknown): Promise<Document | null> {
  let parsed: URL;
  try {
    parsed = new URL(String(url), location.href);
  } catch (_error) {
    return Promise.resolve(null);
  }
  if (parsed.origin !== location.origin || typeof fetch !== 'function' || typeof DOMParser !== 'function') {
    return Promise.resolve(null);
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), DETAIL_FETCH_TIMEOUT_MS) : null;
  return fetch(parsed.href, {
    credentials: 'same-origin',
    signal: controller ? controller.signal : undefined,
  })
    .then((response) => {
      if (!response || !response.ok) return null;
      if (redirectedToOtherOrigin(response, location.origin)) return null;
      if (!isHtmlContentType(response.headers && response.headers.get('content-type'))) return null;
      return readBoundedText(response, DETAIL_RESPONSE_MAX_BYTES);
    })
    .then((html) => (html ? new DOMParser().parseFromString(html, 'text/html') : null))
    .catch(() => null)
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}

/** 글자·주소 정리에 legacy 함수를 쓰는 판정들 */
export function createPaperControlReader(deps: PaperCaptureDeps) {
  const normalizeSpaces = deps.normalizeSpaces;

  function controlText(control: ControlLike | null | undefined): string {
    if (!control) {
      return '';
    }
    let text = [
      control.textContent,
      control.value,
      control.getAttribute && control.getAttribute('title'),
      control.getAttribute && control.getAttribute('alt'),
      control.getAttribute && control.getAttribute('aria-label'),
      control.getAttribute && control.getAttribute('class'),
      control.getAttribute && control.getAttribute('id'),
    ].join(' ');
    if (control.querySelectorAll) {
      Array.from(control.querySelectorAll('img')).forEach((img) => {
        const attr = (name: string) => (img.getAttribute ? img.getAttribute(name) : undefined);
        text += ' ' + [attr('alt'), attr('title'), attr('src')].join(' ');
      });
    }
    return normalizeSpaces(text);
  }

  function sourceText(control: ControlLike | null | undefined): string {
    if (!control || !control.getAttribute) {
      return '';
    }
    const attr = (name: string) => (control.getAttribute as (n: string) => string | null)(name);
    return normalizeSpaces(
      [
        attr('href'),
        attr('onclick'),
        attr('data-url'),
        attr('data-href'),
        attr('data-file'),
        attr('data-filename'),
        attr('download'),
      ].join(' '),
    );
  }

  function isLikelyDownloadControl(control: ControlLike | null | undefined): boolean {
    if (!control) {
      return false;
    }
    const text = controlText(control);
    const source = sourceText(control);
    if (
      matchesPattern(DOWNLOAD_TEXT_PATTERN, DOWNLOAD_TEXT_PATTERN_EXTRA, text) &&
      matchesPattern(DOWNLOAD_SOURCE_PATTERN, DOWNLOAD_SOURCE_PATTERN_EXTRA, `${text} ${source}`)
    ) {
      return true;
    }
    if (/\.pdf(?:[?#]|$)/i.test(source)) {
      return true;
    }
    if (
      matchesPattern(DOWNLOAD_SOURCE_PATTERN, DOWNLOAD_SOURCE_PATTERN_EXTRA, source) &&
      /(?:a|button|input|select|option)/i.test(control.tagName || '')
    ) {
      return true;
    }
    return false;
  }

  function originalFilenameFromControl(control: ControlLike | null | undefined, downloadUrl: string): string {
    if (!control || !control.getAttribute) {
      return deps.filenameFromUrl(downloadUrl);
    }
    const attr = (name: string) => (control.getAttribute as (n: string) => string | null)(name);
    const direct = attr('download') || attr('data-filename') || attr('data-file-name') || attr('title') || '';
    const directPdf = String(direct).match(/([^\\/:"?*<>|]+\.pdf)\b/i);
    if (directPdf) {
      return directPdf[1] as string;
    }
    const textPdf = controlText(control).match(/([^\\/:"?*<>|]+\.pdf)\b/i);
    if (textPdf) {
      return textPdf[1] as string;
    }
    return deps.filenameFromUrl(downloadUrl);
  }

  return { controlText, sourceText, isLikelyDownloadControl, originalFilenameFromControl };
}
