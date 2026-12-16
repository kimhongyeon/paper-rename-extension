// 여러 출처의 서지를 필드별로 합치는 규칙 (PLAN.md 9.1). 병합 규칙은 이 파일 한곳에만 둔다.
// - 출처마다 기본 순위가 있다. 순위가 높은 값이 이긴다. 순위가 같으면 확신도가 높은 값, 그것도 같으면 먼저 있던 값.
// - 'user'(사용자가 고친 값)가 최상위다.
// - 'llm'은 결정론적 출처의 값을 덮어쓰지 않는다(가장 낮은 순위라 빈 필드만 채운다).
// - 자료 유형 'unknown'은 값이 없는 것처럼 다룬다(아는 유형이 늘 이긴다).
// - 부제는 제목을 낸 출처의 것만 쓴다(제목 없이 부제만 있으면 버린다).
// - 학위논문의 발행기관(수여 기관)·학과·학위는 학위논문임을 알아본 출처의 것을 쓴다(그런 출처에 값이 없을 때만 다른 출처).
import type { BibItem, FieldSource, Sourced, SourcedBibItem } from './bib-item';

/**
 * 출처별 기본 순위(클수록 우선). 10.1의 순서: user > bibtex·ris > site-adapter > highwire > json-ld > dublin-core
 * > table-label > opengraph > heuristic > crossref > llm.
 * (4.2: coins를 dublin-core와 table-label 사이에 더했다.)
 * 4.1: 3.1의 표를 10.1에 맞췄다. crossref는 페이지에서 얻은 어떤 값도 덮어쓰지 않는다(국내 논문은 Crossref에 영문 값만
 * 있는 경우가 많아 사이트가 준 한글 값이 늘 우선한다). 내보낸 인용 파일(bibtex·ris)은 사이트가 직접 만든 값이라 맨 위다.
 */
export const SOURCE_RANK: Readonly<Record<FieldSource, number>> = {
  user: 100,
  bibtex: 90,
  ris: 90,
  'site-adapter': 80,
  highwire: 70,
  'json-ld': 65,
  'dublin-core': 60,
  // 4.2: COinS(<span class="Z3988">, OpenURL)는 10.1의 표에 없다. 도서관·참고문헌 도구용 표준이라 사이트가 직접 넣은 값이지만
  // 표현할 수 있는 칸이 적어 Dublin Core 아래, 표 라벨 위에 둔다.
  coins: 55,
  // 5.5: 사용자가 학습시킨 사이트 어댑터. 사이트가 넣은 메타 태그·내장 어댑터 값을 덮지 않고(잘못 배운 선택자가 좋은 값을
  // 이기지 않게), 표 라벨(공용 사전)과 og:title·휴리스틱보다는 앞선다(사용자가 이 사이트를 보고 확인한 규칙이다).
  'user-adapter': 52,
  'table-label': 50,
  opengraph: 40,
  heuristic: 30,
  crossref: 20,
  llm: 10,
};

/** 후보가 지금 값보다 우선하는가 */
export function outranks(candidate: Sourced<unknown>, current: Sourced<unknown> | undefined): boolean {
  if (!current) return true;
  const rankDiff = SOURCE_RANK[candidate.source] - SOURCE_RANK[current.source];
  if (rankDiff !== 0) return rankDiff > 0;
  return candidate.confidence > current.confidence;
}

/** 서지를 차례로 합친다. 앞의 것이 먼저 있던 값이다. */
export function mergeSourced(...items: Array<SourcedBibItem | null | undefined>): SourcedBibItem {
  const result: Record<string, Sourced<unknown>> = {};
  for (const item of items) {
    if (!item) continue;
    for (const [key, candidate] of Object.entries(item) as Array<[keyof BibItem, Sourced<unknown> | undefined]>) {
      if (!candidate) continue;
      // 4.2: 부제는 따로 겨루지 않고 제목과 한 묶음으로 옮긴다(아래 title 처리). 한 출처의 제목에 다른 출처의 부제가 붙지 않게.
      if (key === 'subtitle') continue;
      if (key === 'title') {
        if (outranks(candidate, result.title)) {
          result.title = candidate;
          if (item.subtitle) result.subtitle = item.subtitle;
          else delete result.subtitle;
        }
        continue;
      }
      if (key === 'type') {
        // 4.1: 'unknown'은 "모른다"는 뜻이라 순위가 높아도 아는 유형을 지우지 않고, 아는 유형은 늘 'unknown'을 바꾼다.
        // (학위논문 판정이 추출 단계의 type으로 옮겨 간다, 9.1. 유형을 모르는 추출기가 그것을 지우면 안 된다.)
        const current = result.type;
        const candidateKnown = candidate.value !== 'unknown';
        const currentKnown = Boolean(current && current.value !== 'unknown');
        if (candidateKnown !== currentKnown) {
          if (candidateKnown) result.type = candidate;
          continue;
        }
      }
      if (outranks(candidate, result[key])) result[key] = candidate;
    }
  }
  // 4.3: 학위논문을 알아보지 못한 출처의 publisher는 일반 발행처 문구다(citation_publisher "OO대학교 대학원" 등).
  // 학위논문 사항을 읽은 출처는 수여 기관을 따로 정리해 두므로(표 라벨·사이트 DOM·BibTeX school) 그 값이 순위보다 앞선다.
  // 사용자가 고친 값은 그래도 이긴다.
  if (result.type?.value === 'thesis') {
    for (const key of THESIS_FIELDS) {
      let best: Sourced<unknown> | undefined;
      for (const item of items) {
        const candidate = item?.[key];
        if (!candidate || (item.type?.value !== 'thesis' && candidate.source !== 'user')) continue;
        if (outranks(candidate, best)) best = candidate;
      }
      if (best) result[key] = best;
    }
  }
  return result as SourcedBibItem;
}

const THESIS_FIELDS = ['publisher', 'department', 'genre'] as const;
