// 논문 출처(학술 DB) 판정과 첫 화면·목록 화면 판정. 원본: legacy-paper/src/metadata.js(4.14에 src/legacy에서 타입을 붙여 옮김, 본문 그대로).
// 4.6(PLAN.md 10.3): 출처 판정은 사이트 어댑터 찾기(adapter-match)로 한다. 호스트 규칙·경로 지문·제목 지문은 각 어댑터의 match에 있다.
// legacy 출처 이름이 있는 논문 어댑터만 본다(구글 스칼라 등 이름 없는 어댑터가 남은 링크 훑기를 가로막지 않게).
// 학교 프록시 중에는 원래 호스트 이름을 전혀 남기지 않는 곳(불투명 프록시)이 있다. 그럴 때는 문서 자체의 흔적
// (정규 URL, 사이트 이름, 원 사이트로 남은 링크, 고유한 경로)으로 어느 학술 DB의 화면인지 알아낸다.
import { PAPER_SOURCES } from '../config/sources';
import {
  adapterFromDocument,
  isAdapterPage,
  isOutsideDetailPages,
  legacySourceOf,
  matchAdapter,
} from './adapter-match';
import type { CompiledAdapter } from './adapter-compile';
import { builtinAdapters } from './adapters';
import { academicSourceUrl } from './site-policy';

// 4.6: 사이트별 첫 화면 경로는 사이트 어댑터의 pages.main이다. 여기에는 어느 사이트에나 쓰는 공통 첫 화면 경로만 남는다.
const COMMON_MAIN_PATHS = ['/', '/index.html', '/index.do', '/main.do'];

export function isAcademicMainPage(url: unknown): boolean {
  if (!url) return false;
  if (isAdapterPage('main', url)) return true;
  try {
    const path = new URL(academicSourceUrl(url)).pathname.toLowerCase();
    return COMMON_MAIN_PATHS.includes(path);
  } catch {
    // 주소를 해석할 수 없으면 첫 화면이 아닌 것으로 본다.
    return false;
  }
}

// 4.6: 목록 화면은 사이트 어댑터의 pages.list다(주소로 찾은 사이트와, 불투명 프록시에서 문서로 알아낸 출처의 사이트를 본다).
// 4.9: 상세 화면 규칙(pages.detail)을 적은 사이트의 상세 아닌 화면도 목록처럼 페이지 서지를 담지 않는다.
export function isAcademicListPage(url: unknown, knownSource?: string): boolean {
  if (!url) return false;
  return isAdapterPage('list', url, knownSource) || isOutsideDetailPages(url);
}

function paperSourceAdapters(): CompiledAdapter[] {
  // 4.7: 보고서 어댑터에도 legacy 출처 이름이 생겼다. 논문 출처 판정은 논문 어댑터만 본다.
  return builtinAdapters().filter((adapter) => adapter.spec.kind === 'paper' && adapter.spec.legacySource);
}

/** 경로만으로 학술 DB 화면임을 알 수 있는 고유한 주소 모양(어댑터의 match.paths). 불투명 프록시에서 쓴다. */
export function pathSignatureSource(url: unknown): string {
  let pathname = '';
  try {
    pathname = new URL(String(url || '')).pathname;
  } catch {
    return '';
  }
  const adapter = paperSourceAdapters().find((candidate) => candidate.paths.some((re) => re.test(pathname)));
  return (adapter && adapter.spec.legacySource) || '';
}

function currentUrl(url: unknown): string {
  return (url as string) || (globalThis.location && globalThis.location.href) || '';
}

export function detectSourceFromDocument(doc: Document | null | undefined, url?: unknown): string {
  const unknown = PAPER_SOURCES.UNKNOWN;
  if (!doc || typeof doc.querySelector !== 'function') return unknown;
  const adapter = adapterFromDocument(doc, currentUrl(url), paperSourceAdapters());
  return (adapter && adapter.spec.legacySource) || unknown;
}

export function detectSource(url?: unknown): string {
  return legacySourceOf(matchAdapter(currentUrl(url), null, paperSourceAdapters()));
}
