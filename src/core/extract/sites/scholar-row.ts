// 사이트 어댑터 코드 모듈 'scholar-row' (PLAN.md 10.3·10.4, 4.8): 구글 스칼라 결과 한 줄(listRow)의 제목·저자줄을 읽는다.
// legacy metadata의 parseScholarResultRow에서 행 읽기 부분을 옮겼다(본문 그대로). 정리 단계(normalizeMetadata)는 legacy에 남는다.
// 행·제목·저자줄 선택자는 어댑터의 listRow가 정한다. 스칼라에 따로 요청을 보내지 않는다(봇 차단): 화면에 보이는 글자만 읽는다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import type { SiteAdapter } from '../../sites/adapter';
import { findAdapter } from '../../sites/adapter-match';
import { UNDETERMINED_LANGUAGE } from '../page-language';
import { cleanValue, textOf } from '../text';

export type ListRowRule = NonNullable<SiteAdapter['listRow']>;

/** 결과 행에서 읽은 글자(정리하기 전) */
export interface ScholarRowText {
  /** 제목(앞의 [PDF]·[HTML]·[인용] 배지를 뗐다) */
  title: string;
  authors: string[];
  journal: string;
  year: string;
  /**
   * 스칼라가 줄여 보인 칸(4.8). 저자는 마지막으로 보인 이름에 붙은 "…"(이름은 온전하고 뒤 저자가 빠졌다), 학술지는 띄운 뒤 "…"
   * (`International journal of …`). 값에는 "…"를 넣지 않는다(파일명에 잘린 표시가 들어가지 않게).
   */
  truncated: Array<'authors' | 'journalName'>;
}

/** 이 페이지가 결과 행 모듈(scholar-row)을 쓰는 사이트면 그 listRow. 주소로만 찾는다(프록시를 풀어 본다) */
export function scholarListRowFor(pageUrl: unknown): ListRowRule | undefined {
  const spec = findAdapter(pageUrl)?.spec;
  return spec && spec.listRow && spec.modules && spec.modules.includes('scholar-row') ? spec.listRow : undefined;
}

/** 결과 행 하나의 글자. 제목 요소가 없으면 undefined */
export function readScholarRow(container: Element, rule: ListRowRule): ScholarRowText | undefined {
  const titleNode = container.querySelector(rule.title);
  if (!titleNode) return undefined;
  const byline = rule.byline ? container.querySelector(rule.byline) : null;
  const out: ScholarRowText = {
    title: cleanValue(textOf(titleNode))
      .replace(/^(?:\[[^\]]{1,12}\]\s*)+/, '')
      .trim(),
    authors: [],
    journal: '',
    year: '',
    truncated: [],
  };
  const parts = cleanValue(textOf(byline)).split(/\s+[-–]\s+/);
  if (parts[0]) {
    if (/…|\.\.\.$/.test(parts[0])) out.truncated.push('authors');
    out.authors = parts[0]
      .split(/\s*,\s*/)
      .map((name) => cleanValue(name.replace(/…|\.\.\.$/g, '')))
      .filter((name) => name && name.length <= 40);
  }
  if (parts.length >= 3) {
    const venue = parts.slice(1, -1).join(' - ');
    const yearMatch = venue.match(/(?:^|[,\s])((?:19|20)\d{2})(?:$|[,\s])/);
    if (yearMatch) out.year = yearMatch[1] as string;
    const journal = cleanValue(venue.replace(/,?\s*(?:19|20)\d{2}\s*$/, '').replace(/…$/, ''));
    if (journal && !/^(?:19|20)\d{2}$/.test(journal)) {
      out.journal = journal;
      if (/…$/.test(venue.replace(/,?\s*(?:19|20)\d{2}\s*$/, ''))) out.truncated.push('journalName');
    }
  } else if (parts.length === 2) {
    const yearMatch = (parts[1] as string).match(/((?:19|20)\d{2})/);
    if (yearMatch) out.year = yearMatch[1] as string;
  }
  return out;
}

/**
 * 결과 한 줄의 언어(4.8). 결과 화면에는 여러 언어의 논문이 섞이고, 문서의 lang은 스칼라 화면의 언어(hl=ko)라 논문의 언어가
 * 아니다. 4.4 페이지 언어 규칙처럼 한글이 보이면(제목·저자·학술지) 'ko', 아니면 정하지 않는다(범용 규칙).
 */
export function scholarRowLanguage(row: ScholarRowText): string {
  return /[가-힣]/.test([row.title, row.journal, ...row.authors].join(' ')) ? 'ko' : UNDETERMINED_LANGUAGE;
}
