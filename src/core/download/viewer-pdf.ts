import { validSuggestion } from './suggestion';

// Chrome은 자체 다운로드에도 onDeterminingFilename을 호출하며 download의 filename을 무시한다.
// 팝업이 닫혀도 처리할 수 있도록 최초 요청 주소와 미리보기를 세션에 한 번만 전달한다.
const VIEWER_PDF_KEY_PREFIX = 'pendingViewerPdf:';

// 서로 다른 원문을 연달아 받아도 이름이 섞이지 않게 하고 서명된 주소는 저장하지 않는다.
export async function viewerKey(url: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return (
    VIEWER_PDF_KEY_PREFIX + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  );
}

export function viewerSuggestion(pending: unknown, mime?: string) {
  if (!pending || typeof pending !== 'object' || mime !== 'application/pdf') return null;
  const { filename, time } = pending as Record<string, unknown>;
  if (typeof time !== 'number' || !Number.isFinite(time) || Math.abs(Date.now() - time) > 60000) return null;
  if (typeof filename !== 'string' || !/\.pdf$/i.test(filename)) return null;
  return validSuggestion({ filename, conflictAction: 'uniquify' });
}

// dCollection은 검색 목록에 상세 서지를 남기고 도구 모음 없는 창에 원문을 연다.
export function collectionViewerId(url: unknown) {
  if (typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !/(^|\.)dcollection\.net$/.test(parsed.hostname)) return undefined;
    return parsed.pathname.match(/^\/public_resource\/pdf\/(\d+)(?:_\d+)?\.pdf$/i)?.[1];
  } catch {
    return undefined;
  }
}

export function matchesCollectionViewer(pageUrl: unknown, viewerUrl: unknown) {
  const id = collectionViewerId(viewerUrl);
  if (!id || typeof pageUrl !== 'string' || typeof viewerUrl !== 'string') return false;
  try {
    const page = new URL(pageUrl);
    return page.origin === new URL(viewerUrl).origin && page.pathname === '/srch/srchDetail/' + id;
  } catch {
    return false;
  }
}
