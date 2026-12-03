// 논문 다운로드와 수집한 논문 정보를 짝짓는 데 쓰는 함수들 (PLAN.md 8.1, 2.18).
// src/legacy/paper/background-core.ts에서 옮겼다. 본문은 그대로이고 타입만 붙였다.
// 이 파일의 앞부분은 상태 없는 주소·다운로드 판정이다.
import { builtinAdapters } from '../sites/adapters';
import { hostMatchesDomain } from '../sites/registry';

/** 크롬 DownloadItem 중 판정에 쓰는 필드(+ 우리가 붙이는 tabUrl·tabId 해석 결과) */
export interface DownloadLike {
  id?: number;
  url?: string;
  finalUrl?: string;
  referrer?: string;
  tabUrl?: string;
  filename?: string;
  mime?: string;
  tabId?: number;
  byExtensionId?: string;
  byExtensionName?: string;
  tabIdResolved?: boolean;
  tabIdFromFocus?: boolean;
}

export function normalizeUrl(value: unknown): string {
  try {
    return decodeURIComponent(String(value || ''));
  } catch (_error) {
    return String(value || '');
  }
}

export function hostnameOf(value: unknown): string {
  try {
    return new URL(String(value || '')).hostname.toLowerCase();
  } catch (_error) {
    return '';
  }
}

export function downloadValues(downloadItem: DownloadLike | null | undefined): string[] {
  return [
    downloadItem && downloadItem.url,
    downloadItem && downloadItem.finalUrl,
    downloadItem && downloadItem.referrer,
    downloadItem && downloadItem.tabUrl,
    downloadItem && downloadItem.filename,
  ].filter(Boolean) as string[];
}

export function downloadUrlMatches(contextUrl: string, itemUrl: string): boolean {
  if (itemUrl === contextUrl) return true;
  try {
    const context = new URL(contextUrl);
    const item = new URL(itemUrl);
    return context.origin === item.origin && context.pathname.length > 1 && itemUrl.startsWith(contextUrl);
  } catch (_error) {
    return false;
  }
}

export function isLikelyViewerDownload(downloadItem: DownloadLike | null | undefined): boolean {
  const text = normalizeUrl(downloadValues(downloadItem).join(' '));
  return /(?:viewer|view|download|down|file|pdf|riss|kci|원문|다운로드)/i.test(text);
}

/** dCollection 주소에서 항목 번호를 뽑는다. 원본: legacy-paper/src/background.js(2.4에서 legacy metadata로, 4.14에 여기로 옮김, 본문 그대로). */
export function extractDcollectionId(urlText: unknown): string {
  if (!urlText) {
    return '';
  }
  const raw = String(urlText);
  // 경로 패턴은 dCollection 주소에서만 본다. RISS 상세(/search/detail/DetailView.do)까지
  // "DetailView"라는 같은 ID로 묶여 서로 다른 논문이 섞이던 문제가 있었다.
  let host = '';
  try {
    host = new URL(raw).hostname;
  } catch {
    // 상대 주소 등 해석할 수 없는 값은 호스트 없이(dCollection일 수도 있는 것으로) 본다.
  }
  const dcollectionHost = !host || /dcollection|dcoll/i.test(host);
  const inlineMatch =
    raw.match(/(?:streamdocsId|sItemId)[=;:'"]+([A-Za-z0-9_-]+)/i) ||
    raw.match(/orgView\(\s*['"]?([A-Za-z0-9_-]+)/i) ||
    raw.match(/\/public_resource\/pdf\/([A-Za-z0-9_-]+?)(?:[_.]|$)/i) ||
    (dcollectionHost &&
      raw.match(/\/(?:srch\/srchDetail|common\/orgView|search\/detail|public_resource\/detail)\/([A-Za-z0-9_-]+)/i)) ||
    (dcollectionHost && raw.match(/\/handler\/[^/]+\/([A-Za-z0-9_-]+)/i));
  if (inlineMatch) {
    return inlineMatch[1] ?? '';
  }
  return '';
}

/**
 * 주소에서 논문 ID를 뽑는다(같은 논문인지 비교하는 데 쓴다).
 * @param extractDcollectionId dCollection 주소의 항목 번호를 뽑는 함수(metadata 모듈의 것을 넘긴다)
 */
export function extractPaperId(
  urlText: string | null | undefined,
  extractDcollectionId: (url: string) => string,
): string {
  if (!urlText) {
    return '';
  }
  const dcollectionId = extractDcollectionId(urlText);
  if (dcollectionId) {
    return `dcollection:${dcollectionId}`;
  }
  try {
    const parsed = new URL(urlText);
    // RISS의 p_mat_type은 자료 유형 코드(학술지논문·학위논문 등)라 논문을 구분하지 못한다.
    // control_no가 RISS의 실제 논문 번호다.
    const keys = [
      'control_no',
      'controlNo',
      'cn',
      'artiId',
      'key',
      'nodeId',
      'artId',
      'articleId',
      'sItemId',
      'streamdocsId',
      'docId',
      'thesisId',
      'articleSeq',
    ];
    // KCI처럼 "sereArticleSearchBean.artiId" 형태로 감싼 이름도 같은 ID로 본다.
    const params = new Map<string, string>();
    for (const [name, value] of parsed.searchParams.entries()) {
      const shortName = String(String(name).split('.').pop()).toLowerCase();
      if (value && !params.has(shortName)) params.set(shortName, value);
    }
    for (const key of keys) {
      const val = params.get(key.toLowerCase());
      if (val) {
        return `${key}:${val}`;
      }
    }
    const earticleMatch = parsed.pathname.match(/\/Article\/([A-Za-z0-9]+)/i);
    if (earticleMatch) {
      return `earticle:${earticleMatch[1]}`;
    }
    const scholarMatch = parsed.pathname.match(/\/article\/detail\/([A-Za-z0-9]+)/i);
    if (scholarMatch) {
      return `scholar:${scholarMatch[1]}`;
    }
    // 4.9·4.14: 경로에 논문 번호가 있는 사이트(리서치게이트)는 어댑터의 download.idPath로 읽는다. 그 사이트 도메인 주소에서만 본다.
    // eArticle·교보 스콜라의 위 규칙은 어느 호스트에서나 보던 것이라(학교 프록시 경로 포함) 그대로 둔다.
    for (const adapter of builtinAdapters()) {
      if (!adapter.idPath || !adapter.spec.domains.some((domain) => hostMatchesDomain(parsed.hostname, domain)))
        continue;
      const idMatch = parsed.pathname.match(adapter.idPath);
      if (idMatch && idMatch[1]) {
        return `${adapter.id}:${idMatch[1]}`;
      }
    }
  } catch (_error) {
    const match = urlText.match(/(?:control_no|cn|artiId|key|nodeId|sItemId|streamdocsId)[=;:'"]+([A-Za-z0-9_-]+)/i);
    if (match) {
      return match[1] as string;
    }
  }
  return '';
}

export function keyedPaperIdParts(value: unknown): { key: string; value: string } | null {
  const id = String(value || '');
  const index = id.indexOf(':');
  return index > 0 ? { key: id.slice(0, index).toLowerCase(), value: id.slice(index + 1) } : null;
}

// 같은 종류의 논문 ID가 서로 다르면 확실히 다른 논문이다.
// (dCollection의 sItemId/streamdocsId처럼 서로 다른 ID 체계는 비교하지 않는다.)
export function conflictingPaperIds(itemId: unknown, contextId: unknown): boolean {
  const left = keyedPaperIdParts(itemId);
  const right = keyedPaperIdParts(contextId);
  return Boolean(left && right && left.key === right.key && left.key !== 'dcollection' && left.value !== right.value);
}

const DOCUMENT_DOWNLOAD_PATTERN = /\.(?:pdf|hwp|hwpx|doc|docx|epub|djvu|zip)(?:$|[?#])/i;

export function isDocumentDownload(downloadItem: DownloadLike | null | undefined): boolean {
  if (!downloadItem) return false;
  if (/^application\/(?:x-)?pdf\b|hwp|msword|wordprocessingml|epub/i.test(String(downloadItem.mime || ''))) return true;
  return (
    DOCUMENT_DOWNLOAD_PATTERN.test(String(downloadItem.filename || '')) ||
    DOCUMENT_DOWNLOAD_PATTERN.test(String(downloadItem.finalUrl || downloadItem.url || ''))
  );
}

export function siteKey(value: unknown): string {
  const host = hostnameOf(value);
  if (!host) return '';
  const labels = host.split('.');
  const secondLevel = labels[labels.length - 2] || '';
  const take =
    labels.length >= 3 && /^(?:ac|co|go|or|re|ne|pe|ed|es|hs|ms|kg|mil|com|net|org|edu|gov)$/i.test(secondLevel)
      ? 3
      : 2;
  return labels.slice(-take).join('.');
}

// 자식 탭이 부모 논문의 원문을 띄운 창으로 보이는가를 주소 모양으로 볼 때 쓰는 패턴.
export const VIEWER_LIKE_PATTERN =
  /view|viewer|pdf|down|original|orte|fulltext|full_text|full-text|원문|stream|ebook|doc|file|article|paper/i;
