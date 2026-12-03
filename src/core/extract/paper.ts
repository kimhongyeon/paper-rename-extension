// 논문 페이지 추출 (PLAN.md 10.1, 4.3): 표준 추출기 일곱 개 + 표 라벨 + 사이트 DOM(임시) + 휴리스틱 폴백을 파이프라인으로 돌린다.
// legacy extractFromDocument는 출처를 정해진 순서로 덮어쓰거나 빈 칸만 채웠다. 여기서는 출처 순위(core/model/merge)로 합친다.
// - table-label: 상세 페이지의 "라벨 | 값" 표(heuristic/table-labels).
// - site-adapter: KCI·dCollection 상세 화면의 DOM(sites/legacy-dom). 4.6에서 선언형 어댑터로 바뀐다. 사이트는 부르는 쪽이 정한
//   legacy 출처 이름(예: 'KCI')으로 고른다.
// - heuristic: 제목(사이트별 선택자 → og:title → <title>), 저자 요소, 본문 연도, doi.org 링크. 가장 낮은 축이라 빈 칸만 채운다.
// 콘텐츠 스크립트에서 돈다: 템플릿 엔진·zod를 가져오지 않는다.
import { textOf, type ParentNodeLike } from './text';
import { splitAuthors } from '../locale/ko/text';
import { detectPageLanguage } from './page-language';
import { runExtractors, type ExtractResult } from './pipeline';
import { textRulesOf } from './text-rules';
import { adapterByLegacySource } from '../sites/adapter-match';
import type { ExtractInput, Extractor } from './types';
import { bodyYear, extractAuthorsBySelector, extractTitle } from './heuristic/fallback';
import { applyFactsToMetadata, collectFactsFromDocument } from './heuristic/table-labels';
import { readAdapterFields } from './sites/adapter-fields';
import { parseDcollectionDom, parseKciCitationText, parseKciDom } from './sites/modules';
import { findDoi } from './standard/doi';
import { sourcedFromFields, STANDARD_EXTRACTORS } from './standard/extractors';
import type { PaperFields } from './standard/meta-tags';

/** 표준 출처보다 아래인 축의 기본 확신도 */
export const HEURISTIC_CONFIDENCE = 0.6;

// legacy mergePreferExtra와 같다(값이 있는 칸은 덮어쓰고, 저자는 목록이 비지 않을 때만).
function mergePreferExtra(base: PaperFields, extra: PaperFields): PaperFields {
  const next: PaperFields = { ...base };
  for (const [key, value] of Object.entries(extra || {})) {
    if (key === 'authors') {
      const authors = Array.isArray(value) ? value : splitAuthors(value);
      if (authors.length) next.authors = authors;
      continue;
    }
    if (value) next[key] = value;
  }
  return next;
}

export const tableLabelExtractor: Extractor = {
  id: 'table-label',
  extract: (input) =>
    sourcedFromFields(
      applyFactsToMetadata({}, collectFactsFromDocument(input.document), textRulesOf(input)),
      'table-label',
      HEURISTIC_CONFIDENCE,
    ),
};

type BodyDocument = ParentNodeLike & { body?: unknown; documentElement?: unknown; title?: string };

function textRoot(document: BodyDocument): unknown {
  return document.body || document.documentElement || document;
}

/** KCI·dCollection 상세 화면(임시, 4.6에서 어댑터로). legacy와 같이 KCI는 DOM 다음 인용 문구가 덮어쓴다. */
export function siteDomExtractor(siteSource: string): Extractor {
  return {
    id: 'site-adapter',
    extract: (input) => {
      const { document } = input;
      // 4.6: 어댑터가 없으면 legacy 출처 이름의 내장 어댑터. 선언형 fields를 읽고, 코드 모듈(modules)의 값이 그 위를 덮는다.
      const adapter = input.adapter ?? adapterByLegacySource(siteSource)?.spec;
      const modules = adapter?.modules ?? [];
      const declared = adapter ? readAdapterFields(document, adapter, textRulesOf(input)) : {};
      let fields: PaperFields = {};
      if (modules.includes('kci-dom') || modules.includes('kci-citation')) {
        // legacy와 같이 DOM 다음 인용 문구가 덮어쓴다.
        fields = mergePreferExtra(
          modules.includes('kci-dom') ? parseKciDom(document) : {},
          modules.includes('kci-citation') ? parseKciCitationText(textOf(textRoot(document as BodyDocument))) : {},
        );
      } else if (modules.includes('dcollection-dom')) {
        fields = parseDcollectionDom(document);
      }
      fields = mergePreferExtra(declared, fields);
      delete fields.source;
      return sourcedFromFields(fields, 'site-adapter');
    },
  };
}

/** 사용자가 학습시킨 어댑터(5.5): fields, 값이 없으면 labels의 표 라벨 */
export const userAdapterExtractor: Extractor = {
  id: 'user-adapter',
  extract: (input) =>
    input.userAdapter
      ? sourcedFromFields(
          readAdapterFields(input.document, input.userAdapter, textRulesOf(input), true),
          'user-adapter',
        )
      : null,
};

/** 제목·저자·연도·DOI 폴백 */
export function heuristicExtractor(siteSource: string): Extractor {
  return {
    id: 'heuristic',
    extract: (input) => {
      const { document } = input;
      const rules = textRulesOf(input);
      const fields: PaperFields = { ...extractTitle(document, siteSource, rules) };
      const authors = extractAuthorsBySelector(document, rules);
      if (authors.length) fields.authors = authors;
      const year = bodyYear(document, rules);
      if (year) fields.year = year;
      const doi = findDoi(document);
      if (doi) fields.doi = doi;
      return sourcedFromFields(fields, 'heuristic', HEURISTIC_CONFIDENCE);
    },
  };
}

export function paperExtractors(siteSource: string): Extractor[] {
  return [
    ...STANDARD_EXTRACTORS,
    tableLabelExtractor,
    siteDomExtractor(siteSource),
    userAdapterExtractor,
    heuristicExtractor(siteSource),
  ];
}

/**
 * 논문 페이지 하나를 추출한다. siteSource는 legacy 출처 이름(사이트 DOM·제목 선택자를 고른다).
 * 4.4: 페이지 글의 언어를 한 번 정해 추출기에 넘기고(추출 규칙을 고른다) 결과 서지의 language에 남긴다.
 */
export function extractPaper(input: ExtractInput, siteSource: string): ExtractResult {
  const language = input.language || input.adapter?.language || detectPageLanguage(input.document, siteSource);
  const result = runExtractors({ ...input, language }, paperExtractors(siteSource));
  result.item.language = language;
  return result;
}
