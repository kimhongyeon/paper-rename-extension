// 주소·문서에 맞는 사이트 어댑터 찾기 (PLAN.md 10.3, 4.5).
// legacy detectSource·detectSourceFromDocument(metadata.ts)와 같은 순서로 찾는다. 4.6에서 legacy 출처 판정을 이것으로 바꾼다.
// 1. 주소: 프록시를 푼 주소(site-policy academicSourceUrl)에 어댑터의 match.urls가 맞는 첫 어댑터(느슨함: 학교 프록시 호스트).
// 2. 그래도 없으면 등록 도메인이 정확히 맞는 어댑터(국회도서관·구글 스칼라·국가유산처럼 legacy 출처 이름이 없던 사이트).
// 3. 1에서 찾지 못했고 문서가 있으면 문서의 흔적: 정규 주소·og:url·citation_*_url → 경로 지문 → 문서 제목·사이트 이름 →
//    원 사이트로 남은 링크(앞 400개). 흔적으로 찾은 어댑터가 2의 것보다 앞선다(legacy와 같다).
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { q, qAll, type ParentNodeLike } from '../extract/text';
import { urlRuleMatches, type CompiledAdapter } from './adapter-compile';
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
