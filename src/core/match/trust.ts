// 컨텍스트 신뢰 규칙(PLAN.md S2, S9). 페이지가 보낸 주소를 그대로 믿지 않는다.
// 백그라운드 메시지 라우터(start.ts)가 두 쪽(논문·보고서)의 컨텍스트를 받기 전에 여기를 거친다.
import { isAllowedProxyUrl, isAllowedSiteUrl, isRegisteredSiteUrl } from '../sites/site-policy';

/**
 * 컨텍스트를 보낸 페이지의 신뢰 등급. 페이지가 보낸 값이 아니라 보낸 주소로 백그라운드가 정한다.
 * - registered: 등록 사이트(src/core/sites/registry.ts)
 * - proxy: 사용자가 허용한 프록시
 * - allowed: 사용자가 허용한 그 밖의 사이트
 * - one-shot: 그 밖의 사이트. 2.10부터 콘텐츠 스크립트는 등록·허용 사이트에서만 돌므로, 이런 컨텍스트는 사용자가
 *   팝업을 열어 한 번 넣은 스크립트(일회성 추출, PLAN.md S8.2)에서만 온다. 다른 사이트의 다운로드를 가져가지 못한다.
 */
export type ContextTrust = 'registered' | 'proxy' | 'allowed' | 'one-shot';

/** 메시지 발신자. 크롬의 runtime.MessageSender 중 쓰는 부분. */
export interface SenderLike {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: { id?: number; url?: string };
}

function parse(value: unknown): URL | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isHttp(url: URL | null): url is URL {
  return Boolean(url) && (url!.protocol === 'http:' || url!.protocol === 'https:');
}

/** 등록 가능한 도메인을 어림한다(원본 논문 background.js의 siteKey와 같은 규칙). */
export function siteKeyOf(value: unknown): string {
  const url = parse(value);
  const host = url ? url.hostname.toLowerCase() : '';
  if (!host) return '';
  const labels = host.split('.');
  const secondLevel = labels[labels.length - 2] || '';
  const take =
    labels.length >= 3 && /^(?:ac|co|go|or|re|ne|pe|ed|es|hs|ms|kg|mil|com|net|org|edu|gov)$/i.test(secondLevel)
      ? 3
      : 2;
  return labels.slice(-take).join('.');
}

/** 두 주소가 같은 사이트(등록 가능한 도메인)인가. */
export function sameSite(left: unknown, right: unknown): boolean {
  const a = siteKeyOf(left);
  return Boolean(a) && a === siteKeyOf(right);
}

/** 보낸 프레임의 출처. about:blank·srcdoc 프레임은 sender.origin이 만든 쪽 출처다. */
function senderOrigin(sender: SenderLike): string {
  if (sender.origin && sender.origin !== 'null') return sender.origin;
  const url = parse(sender.url);
  return isHttp(url) ? url.origin : '';
}

/**
 * 컨텍스트의 페이지 주소를 정한다. 페이지가 보낸 주소는 보낸 프레임과 같은 출처일 때만 쓴다
 * (about:blank 프레임은 부모 주소를 보내는데, 그 출처가 sender.origin과 같다). 아니면 보낸 프레임의 주소,
 * 그것도 없으면 탭 주소를 쓴다.
 */
export function resolvePageUrl(claimed: unknown, sender: SenderLike): string {
  const origin = senderOrigin(sender);
  const claimedUrl = parse(claimed);
  if (isHttp(claimedUrl) && origin && claimedUrl.origin === origin) return claimedUrl.href;
  const frameUrl = parse(sender.url);
  if (isHttp(frameUrl)) return frameUrl.href;
  const tabUrl = parse(sender.tab?.url);
  return isHttp(tabUrl) ? tabUrl.href : '';
}

export function classifyTrust(pageUrl: string): ContextTrust {
  if (isRegisteredSiteUrl(pageUrl)) return 'registered';
  if (isAllowedProxyUrl(pageUrl)) return 'proxy';
  if (isAllowedSiteUrl(pageUrl)) return 'allowed';
  return 'one-shot';
}

/** 다른 사이트의 다운로드 주소를 컨텍스트에 붙여도 되는 등급. */
export function canClaimCrossSiteDownload(trust: ContextTrust): boolean {
  return trust === 'registered' || trust === 'proxy';
}

export interface TrustedContextFields {
  pageUrl: string;
  downloadUrl: string;
  trust: ContextTrust;
  origin: string;
}

/**
 * 페이지가 보낸 컨텍스트의 주소 필드를 신뢰 규칙에 맞게 고친다. 그 밖의 필드는 그대로 둔다.
 * - pageUrl: resolvePageUrl
 * - trust, origin: 보낸 주소로 정한다(페이지가 보낸 값은 덮어쓴다)
 * - downloadUrl: 등록 사이트·허용 프록시가 아니면 같은 사이트의 주소만 남긴다
 */
export function applyTrust<T extends Record<string, unknown>>(
  context: T,
  sender: SenderLike,
): T & TrustedContextFields {
  const pageUrl = resolvePageUrl(context.pageUrl, sender);
  const trust = classifyTrust(pageUrl);
  const claimedDownload = typeof context.downloadUrl === 'string' ? context.downloadUrl : '';
  const downloadUrl =
    claimedDownload && !canClaimCrossSiteDownload(trust) && !sameSite(claimedDownload, pageUrl) ? '' : claimedDownload;
  return { ...context, pageUrl, downloadUrl, trust, origin: senderOrigin(sender) || (parse(pageUrl)?.origin ?? '') };
}

/** 확장 내부(같은 확장)에서 온 메시지인가. */
export function isOwnExtension(sender: SenderLike, runtimeId: string | undefined): boolean {
  return Boolean(runtimeId) && sender.id === runtimeId;
}

/** 콘텐츠 스크립트가 보낸 메시지인가(탭 안의 프레임). */
export function isFromContentScript(sender: SenderLike): boolean {
  return Boolean(sender.tab) && Number.isInteger(sender.tab!.id);
}

/** 확장 페이지(팝업·옵션)가 보낸 메시지인가. */
export function isFromExtensionPage(sender: SenderLike, runtimeId: string | undefined): boolean {
  if (!runtimeId) return false;
  const url = parse(sender.url);
  return Boolean(url) && url!.protocol === 'chrome-extension:' && url!.hostname === runtimeId;
}
