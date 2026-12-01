// COinS 파서 (PLAN.md 10.1, 4.2, 새로 더함). <span class="Z3988" title="ctx_ver=Z39.88-2004&rft.atitle=…">
// 참고문헌 도구(Zotero 등)용 OpenURL ContextObject다. 값은 legacy 논문 메타데이터의 모양으로 낸다(다른 표준 파서와 같이).
import { normalizeDoi } from './doi';
import { cleanValue, isUsableTitle, parsePages, parseYear, qAll, type ParentNodeLike } from '../text';
import { koTextRules } from '../../locale/ko/rules';
import type { TextRules } from '../text-rules';
import type { PaperFields } from './meta-tags';

/** 학위논문이라고 밝힌 경우(rft.genre=dissertation 또는 dissertation 형식) */
export const COINS_THESIS = '__coinsThesis';

export function parseCoins(doc: ParentNodeLike, rules: TextRules = koTextRules): PaperFields {
  // 4.3: 참고문헌 목록·검색 결과·위키 문서는 COinS를 여러 개 담는다. 그 가운데 어느 것도 이 페이지의 글이라 할 수 없어
  // 페이지에 하나만 있을 때만 읽는다.
  const spans = qAll(doc, 'span.Z3988[title]');
  if (spans.length !== 1) return {};
  const raw = spans[0]?.getAttribute('title');
  if (!raw) return {};
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw.replace(/&amp;/g, '&'));
  } catch {
    return {};
  }
  const get = (key: string) => cleanValue(params.get(key));
  const out: PaperFields = {};
  const title = get('rft.atitle') || get('rft.title') || get('rft.btitle');
  if (title && isUsableTitle(title)) Object.assign(out, rules.splitTitle(title));
  const authors = params.getAll('rft.au').map(cleanValue).filter(Boolean);
  if (!authors.length) {
    const last = get('rft.aulast');
    const first = get('rft.aufirst');
    const name = /[가-힣]/.test(`${last}${first}`) ? `${last}${first}` : [first, last].filter(Boolean).join(' ');
    if (name) authors.push(name);
  }
  if (authors.length) out.authors = rules.authorsFromList(authors);
  const journal = get('rft.jtitle') || get('rft.stitle');
  if (journal) out.journalName = journal;
  const publisher = get('rft.pub') || get('rft.inst');
  if (publisher) out.publisher = publisher;
  const year = parseYear(get('rft.date'));
  if (year) out.year = year;
  const volume = get('rft.volume');
  if (volume) out.volume = volume;
  const issue = get('rft.issue');
  if (issue) out.issue = issue;
  const spage = get('rft.spage');
  const epage = get('rft.epage');
  if (spage) {
    out.pageFirst = spage.replace(/[^\d]/g, '');
    if (epage) out.pageLast = epage.replace(/[^\d]/g, '');
  } else if (get('rft.pages')) {
    Object.assign(out, parsePages(get('rft.pages')));
  }
  const doi = params
    .getAll('rft_id')
    .map((id) => (/^info:doi\//i.test(id) ? normalizeDoi(id.replace(/^info:doi\//i, '')) : ''))
    .find(Boolean);
  if (doi) out.doi = doi;
  if (/dissertation/i.test(`${get('rft.genre')} ${get('rft_val_fmt')}`)) out[COINS_THESIS] = true;
  return out;
}
