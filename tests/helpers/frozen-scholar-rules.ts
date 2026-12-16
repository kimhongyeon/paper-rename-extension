// legacy 코드를 그대로 얼려 둔 것. 4.14: 본문은 그대로 두고 타입만 붙였다.
// 4.8(PLAN.md 10.4) 시작 전의 구글 스칼라 결과 행 읽기와 화면 판정을 얼려 둔 기준.
// 원본(01aa06e): src/legacy/paper/metadata.ts의 parseScholarResultRow, src/core/capture/paper-content.ts의 isGoogleScholarPage
// (location.hostname 대신 인수). 정리 단계(normalizeMetadata)는 살아 있는 것을 쓴다: 4.8은 행 읽기만 바꾼다.
import { cleanValue, isUsableTitle, textOf } from '../../src/core/extract/text';
import { splitTitle } from '../../src/core/locale/ko/text';
import { normalizeMetadata, type PaperMetadata } from '../../src/core/extract/paper-metadata';

function blankMetadata(source: string, pageUrl: string): PaperMetadata {
  return {
    authors: [],
    titleMain: '',
    titleSub: '',
    journalName: '',
    volume: '',
    issue: '',
    publisher: '',
    year: '',
    pageFirst: '',
    pageLast: '',
    originalFilename: '',
    source: source || 'unknown',
    pageUrl: pageUrl || '',
    thesisInstitution: '',
    thesisDept: '',
    thesisDegree: '',
    doi: '',
  };
}

export function legacyParseScholarResultRow(container: Element | null | undefined, pageUrl?: string): PaperMetadata {
  const out = blankMetadata('unknown', pageUrl || '');
  if (!container || typeof container.querySelector !== 'function') return out;
  const titleNode = container.querySelector('.gs_rt, h3');
  const byline = container.querySelector('.gs_a');
  if (!titleNode) return out;
  const title = cleanValue(textOf(titleNode))
    .replace(/^(?:\[[^\]]{1,12}\]\s*)+/, '')
    .trim();
  if (isUsableTitle(title)) Object.assign(out, splitTitle(title));
  const parts = cleanValue(textOf(byline)).split(/\s+[-–]\s+/);
  if (parts[0]) {
    out.authors = parts[0]
      .split(/\s*,\s*/)
      .map((name) => cleanValue(name.replace(/…|\.\.\.$/g, '')))
      .filter((name) => name && name.length <= 40);
  }
  if (parts.length >= 3) {
    const venue = parts.slice(1, -1).join(' - ');
    const yearMatch = venue.match(/(?:^|[,\s])((?:19|20)\d{2})(?:$|[,\s])/);
    if (yearMatch) out.year = yearMatch[1] ?? '';
    const journal = cleanValue(venue.replace(/,?\s*(?:19|20)\d{2}\s*$/, '').replace(/…$/, ''));
    if (journal && !/^(?:19|20)\d{2}$/.test(journal)) out.journalName = journal;
  } else if (parts.length === 2) {
    const yearMatch = (parts[1] ?? '').match(/((?:19|20)\d{2})/);
    if (yearMatch) out.year = yearMatch[1] ?? '';
  }
  return normalizeMetadata(out);
}

/** paper-content.ts의 isGoogleScholarPage(location.hostname 대신 인수) */
export function legacyIsGoogleScholarHost(hostname: string): boolean {
  return /(?:^|\.)scholar\.google\.[a-z.]+$/i.test(hostname) || /scholar[-.]google/i.test(hostname);
}
