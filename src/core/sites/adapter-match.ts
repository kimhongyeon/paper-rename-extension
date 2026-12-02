// 주소·문서에 맞는 사이트 어댑터 찾기 (PLAN.md 10.3, 4.5).
// legacy detectSource·detectSourceFromDocument(metadata.ts)와 같은 순서로 찾는다. 4.6에서 legacy 출처 판정을 이것으로 바꾼다.
// 1. 주소: 프록시를 푼 주소(site-policy academicSourceUrl)에 어댑터의 match.urls가 맞는 첫 어댑터(느슨함: 학교 프록시 호스트).
// 2. 그래도 없으면 등록 도메인이 정확히 맞는 어댑터(국회도서관·구글 스칼라·국가유산처럼 legacy 출처 이름이 없던 사이트).
// 3. 1에서 찾지 못했고 문서가 있으면 문서의 흔적: 정규 주소·og:url·citation_*_url → 경로 지문 → 문서 제목·사이트 이름 →
//    원 사이트로 남은 링크(앞 400개). 흔적으로 찾은 어댑터가 2의 것보다 앞선다(legacy와 같다).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { q, qAll, type ParentNodeLike } from '../extract/text';
import { urlRuleMatches, type CompiledAdapter, type PageKind } from './adapter-compile';
import { builtinAdapters } from './adapters';
import { siteForUrl } from './registry';
import { academicSourceUrl } from './site-policy';

function parse(value: unknown): URL | null {
  try {
    return new URL(String(value || ''));
  } catch (_error) {
    return null;
  }
}

/** 1단계: 어댑터의 match.urls로(프록시를 푼 주소) */
function adapterByUrlRules(value: unknown, adapters: readonly CompiledAdapter[]): CompiledAdapter | undefined {
  const url = parse(academicSourceUrl(value));
  if (!url) return undefined;
  return adapters.find((adapter) => adapter.urls.some((rule) => urlRuleMatches(rule, url, url.hostname)));
}

/** 2단계: 등록 도메인(정확한 호스트 비교, HTTP는 예외 호스트만) */
function adapterByRegistry(value: unknown, adapters: readonly CompiledAdapter[]): CompiledAdapter | undefined {
  const url = parse(value);
  const site = url ? siteForUrl(url) : undefined;
  return site ? adapters.find((adapter) => adapter.id === site.id) : undefined;
}

type SignatureDocument = ParentNodeLike & { title?: string };

function attr(doc: ParentNodeLike, selector: string, name: string): string {
  const element = q(doc, selector);
  return element ? String(element.getAttribute(name) || '') : '';
}

/** 3단계: 문서의 흔적(불투명 프록시) */
export function adapterFromDocument(
  doc: SignatureDocument,
  pageUrl: unknown,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): CompiledAdapter | undefined {
  // 4.10c: 등록 사이트의 화면은 불투명 프록시가 아니다. 그 화면의 다른 사이트 링크(헤리포 논문 화면의 "KCI에서 논문 보기")로
  // 출처를 정하면 그 사이트의 화면 규칙이 엉뚱한 화면에 돈다. 등록 여부는 레지스트리 전체(보고서 사이트 포함)로 본다.
  const page = parse(pageUrl);
  if (page && siteForUrl(page)) return undefined;
  const linked = [
    attr(doc, 'link[rel="canonical" i]', 'href'),
    attr(doc, 'meta[property="og:url" i]', 'content'),
    attr(doc, 'meta[name="citation_abstract_html_url" i]', 'content'),
    attr(doc, 'meta[name="citation_pdf_url" i]', 'content'),
  ];
  for (const value of linked) {
    const found = value ? adapterByUrlRules(value, adapters) : undefined;
    if (found) return found;
  }
  const pathname = parse(pageUrl)?.pathname ?? '';
  const byPath = pathname ? adapters.find((adapter) => adapter.paths.some((re) => re.test(pathname))) : undefined;
  if (byPath) return byPath;
  const names = [
    doc.title,
    attr(doc, 'meta[property="og:site_name" i]', 'content'),
    attr(doc, 'meta[name="application-name" i]', 'content'),
  ].join(' ');
  const byTitle = adapters.find((adapter) => adapter.titles.some((re) => re.test(names)));
  if (byTitle) return byTitle;
  const nodes = qAll(doc, "a[href^='http'], link[href^='http'], script[src^='http'], form[action^='http']").slice(
    0,
    400,
  );
  for (const node of nodes) {
    const value = node.getAttribute('href') || node.getAttribute('src') || node.getAttribute('action');
    const found = value ? adapterByUrlRules(value, adapters) : undefined;
    if (found) return found;
  }
  return undefined;
}

/** 어댑터와 찾은 방법. registry로 찾은 것은 legacy 판정에서는 'unknown'이었다(느슨한 주소 규칙에도 문서 흔적에도 맞지 않았다). */
export interface AdapterMatch {
  adapter: CompiledAdapter;
  by: 'url' | 'document' | 'registry';
}

/** 페이지 주소(와 문서)에 맞는 어댑터와 찾은 방법. 없으면 undefined. */
export function matchAdapter(
  pageUrl: unknown,
  doc?: SignatureDocument | null,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): AdapterMatch | undefined {
  const byUrl = adapterByUrlRules(pageUrl, adapters);
  if (byUrl) return { adapter: byUrl, by: 'url' };
  const fromDocument = doc ? adapterFromDocument(doc, pageUrl, adapters) : undefined;
  if (fromDocument) return { adapter: fromDocument, by: 'document' };
  const byRegistry = adapterByRegistry(pageUrl, adapters);
  return byRegistry ? { adapter: byRegistry, by: 'registry' } : undefined;
}

/** 페이지 주소(와 문서)에 맞는 어댑터. 없으면 undefined. */
export function findAdapter(
  pageUrl: unknown,
  doc?: SignatureDocument | null,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): CompiledAdapter | undefined {
  return matchAdapter(pageUrl, doc, adapters)?.adapter;
}

/** legacy 출처 이름(4.14까지). 찾지 못했거나, 등록 도메인으로만 찾았거나, 이름이 없으면 'unknown' */
export function legacySourceOf(match: AdapterMatch | undefined): string {
  if (!match || match.by === 'registry') return 'unknown';
  return match.adapter.spec.legacySource || 'unknown';
}

/** legacy 출처 이름의 내장 어댑터(4.14까지: 콘텐츠 스크립트·백그라운드가 이 이름을 주고받는다) */
export function adapterByLegacySource(
  source: string | undefined,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): CompiledAdapter | undefined {
  return source && source !== 'unknown' ? adapters.find((adapter) => adapter.spec.legacySource === source) : undefined;
}

/**
 * 화면 종류(pages.*) 판정에 쓸 어댑터: 주소 규칙 → 경로 지문(불투명 프록시의 KCI 목록 등) → 등록 도메인.
 * 문서는 보지 않는다(legacy 첫 화면·목록 판정은 주소만 봤다).
 */
function adapterForPage(pageUrl: unknown, adapters: readonly CompiledAdapter[]): CompiledAdapter | undefined {
  const byUrl = adapterByUrlRules(pageUrl, adapters);
  if (byUrl) return byUrl;
  const pathname = parse(pageUrl)?.pathname ?? '';
  const byPath = pathname ? adapters.find((adapter) => adapter.paths.some((re) => re.test(pathname))) : undefined;
  return byPath || adapterByRegistry(pageUrl, adapters);
}

/**
 * 주소가 이 종류의 화면인가(어댑터의 pages 규칙). knownSource는 문서로 알아낸 legacy 출처 이름(불투명 프록시):
 * legacy 목록 판정처럼 주소로 찾은 사이트와 알려진 출처의 사이트 둘 다 본다. 경로는 프록시를 푼 주소의 경로다.
 */
export function isAdapterPage(
  kind: PageKind,
  pageUrl: unknown,
  knownSource?: string,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): boolean {
  const url = parse(academicSourceUrl(pageUrl));
  if (!url) return false;
  const candidates = [adapterForPage(pageUrl, adapters), adapterByLegacySource(knownSource, adapters)];
  return candidates.some((adapter) => (adapter?.pages[kind] || []).some((rule) => urlRuleMatches(rule, url)));
}

/**
 * 4.9: 어댑터가 pages.detail(논문 상세 화면)을 적었는데 주소가 어느 규칙에도 맞지 않으면 논문 화면이 아니다.
 * 등록하면 그 사이트의 모든 화면이 학술 사이트가 되는데, 리서치게이트처럼 프로필·검색·학술지 화면에 다른 논문들의
 * 다운로드 링크가 늘어서는 사이트는 그 화면의 글자로 서지를 지으면 다른 논문의 이름이 붙는다. 그런 화면은 목록처럼
 * 페이지 서지를 담지 않고, 클릭한 줄의 글자로도 짓지 않는다(파일 이름을 바꾸지 않는다). pages.detail이 없는 어댑터는 해당 없다.
 */
export function isOutsideDetailPages(
  pageUrl: unknown,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): boolean {
  const url = parse(academicSourceUrl(pageUrl));
  if (!url) return false;
  const detail = adapterForPage(pageUrl, adapters)?.pages.detail;
  return Boolean(detail && detail.length && !detail.some((rule) => urlRuleMatches(rule, url)));
}

/**
 * 4.10: 다운로드가 상세 화면 규칙(pages.detail) 밖의 화면에서 시작됐는가(다운로드의 referrer로 본다). 그런 화면은 일부러
 * 정보를 담지 않으므로(isOutsideDetailPages), 그 화면에서 받은 파일에 남아 있는 것은 앞서 본 다른 논문의 정보뿐이다.
 * 크롬이 출처만 남긴 referrer(다른 출처로 보낼 때, 예: https://independent.academia.edu/)는 그 호스트가 어떤 상세 규칙에도
 * 맞을 수 없을 때만 밖으로 본다(https://www.researchgate.net/은 상세 화면일 수 있어 모른다).
 */
export function isOutsideDetailReferrer(
  referrer: unknown,
  adapters: readonly CompiledAdapter[] = builtinAdapters(),
): boolean {
  const url = parse(referrer);
  if (!url) return false;
  if (url.pathname === '/' && !url.search) {
    const detail = adapterForPage(referrer, adapters)?.pages.detail;
    return Boolean(
      detail && detail.length && detail.every((rule) => rule.host !== undefined && !rule.host.test(url.hostname)),
    );
  }
  return isOutsideDetailPages(referrer, adapters);
}
