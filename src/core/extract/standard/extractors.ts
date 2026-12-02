// 표준 추출기 (PLAN.md 10.1, 4.2): 표준 파서의 결과(legacy 논문 메타데이터 모양)를 출처가 붙은 서지로 바꾼다.
// - 한 출처에 추출기 하나: highwire(citation_*), dublin-core, opengraph(일반 SEO 태그 포함), json-ld, bibtex, ris, coins.
// - DOI: citation_doi는 highwire, DC.Identifier·dc.identifier·doi 메타 태그는 dublin-core가 낸다.
//   doi.org 링크에서 찾는 것은 휴리스틱이라 4.3의 heuristic 추출기가 맡는다.
// - 자료 유형은 출처가 학위논문임을 보일 때만 'thesis'로 내고, 그 밖에는 'unknown'이다(학술지명이 있다고 학술지 논문이라 단정하지 않는다).
//   병합에서 'unknown'은 아는 유형을 지우지 않는다(core/model/merge).
// 4.4: 글자 규칙은 페이지 글의 언어로 고른다(core/extract/text-rules).
import { fromPaperMetadata, looksLikeThesis, type PaperMetadataLike } from '../../model/convert';
import { toSourced, type FieldSource, type SourcedBibItem } from '../../model/bib-item';
import { metaContent } from '../text';
import { runExtractors, type ExtractResult } from '../pipeline';
import { textRulesOf } from '../text-rules';
import type { ExtractInput, Extractor } from '../types';
import {
  BIBTEX_ENTRY_PATTERN,
  findCitationExportText,
  parseBibtex,
  parseRis,
  RIS_ENTRY_PATTERN,
} from './citation-export';
import { COINS_THESIS, parseCoins } from './coins';
import { normalizeDoi } from './doi';
import { parseJsonLd } from './json-ld';
import {
  metaContentByName,
  parseDublinCoreMetaTags,
  parseHighwireMetaTags,
  parseOpenGraphMetaTags,
  type PaperFields,
} from './meta-tags';

/** 표준 출처의 기본 확신도(같은 순위끼리 겨룰 일이 없어 지금은 모두 같다) */
export const STANDARD_CONFIDENCE = 0.9;

/** 파서 결과 → 출처가 붙은 서지 */
export function sourcedFromFields(
  fields: PaperFields,
  source: FieldSource,
  confidence = STANDARD_CONFIDENCE,
): SourcedBibItem | null {
  if (!fields || !Object.keys(fields).length) return null;
  const reportInstitution = String(fields.reportInstitution || '').trim();
  const withPublisher = reportInstitution && !fields.publisher ? { ...fields, publisher: reportInstitution } : fields;
  const item = fromPaperMetadata(withoutComposedThesisPublisher(withPublisher) as PaperMetadataLike);
  const thesis = fields[COINS_THESIS] === true || looksLikeThesis(fields as PaperMetadataLike);
  // D14: 기술 보고서 표시(citation_technical_report_institution). 학위논문 표시가 함께 있으면 학위논문이다.
  item.type = thesis ? 'thesis' : reportInstitution ? 'report' : 'unknown';
  return toSourced(item, source, confidence);
}

/**
 * 4.3: legacy 표 라벨(applyFactsToMetadata)은 학위논문의 publisher를 "기관 학과 학위"로 이어 붙인다. 기관을 못 찾으면 "학과 학위"만 남는데,
 * 이것은 발행기관이 아니라 다른 칸을 이어 붙인 문구라 버린다(다른 출처의 발행기관이 채우게. legacy는 앞 출처의 publisher에서 기관을 찾았다).
 * 다른 출처가 없으면 toPaperMetadata가 같은 문구를 다시 만든다.
 */
function withoutComposedThesisPublisher(fields: PaperFields): PaperFields {
  const institution = String(fields.thesisInstitution || '').trim();
  const composed = [fields.thesisDept, fields.thesisDegree]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
  if (institution || !composed || String(fields.publisher || '').trim() !== composed) return fields;
  const { publisher: _publisher, ...rest } = fields;
  return rest;
}

function withDoi(fields: PaperFields, doi: string): PaperFields {
  return doi ? { ...fields, doi } : fields;
}

export const highwireExtractor: Extractor = {
  id: 'highwire',
  extract: (input) =>
    sourcedFromFields(
      withDoi(
        parseHighwireMetaTags(input.document, textRulesOf(input)),
        normalizeDoi(metaContentByName(input.document, ['citation_doi'])),
      ),
      'highwire',
    ),
};

export const dublinCoreExtractor: Extractor = {
  id: 'dublin-core',
  extract: (input) =>
    sourcedFromFields(
      withDoi(
        parseDublinCoreMetaTags(input.document, textRulesOf(input)),
        normalizeDoi(
          metaContent(input.document, [
            "meta[name='DC.Identifier.DOI']",
            "meta[name='dc.identifier']",
            "meta[name='doi']",
          ]),
        ),
      ),
      'dublin-core',
    ),
};

export const openGraphExtractor: Extractor = {
  id: 'opengraph',
  extract: (input) => sourcedFromFields(parseOpenGraphMetaTags(input.document, textRulesOf(input)), 'opengraph'),
};

export const jsonLdExtractor: Extractor = {
  id: 'json-ld',
  extract: (input) => sourcedFromFields(parseJsonLd(input.document, textRulesOf(input)), 'json-ld'),
};

/** BibTeX와 RIS는 페이지에 있는 내보내기 블록 하나를 각자 자기 형식일 때만 읽는다(legacy parseCitationExport와 같은 판정). */
export const bibtexExtractor: Extractor = {
  id: 'bibtex',
  extract: (input) => {
    const text = findCitationExportText(input.document);
    return BIBTEX_ENTRY_PATTERN.test(text) ? sourcedFromFields(parseBibtex(text, textRulesOf(input)), 'bibtex') : null;
  },
};

export const risExtractor: Extractor = {
  id: 'ris',
  extract: (input) => {
    const text = findCitationExportText(input.document);
    return !BIBTEX_ENTRY_PATTERN.test(text) && RIS_ENTRY_PATTERN.test(text)
      ? sourcedFromFields(parseRis(text, textRulesOf(input)), 'ris')
      : null;
  },
};

export const coinsExtractor: Extractor = {
  id: 'coins',
  extract: (input) => sourcedFromFields(parseCoins(input.document, textRulesOf(input)), 'coins'),
};

export const STANDARD_EXTRACTORS: readonly Extractor[] = [
  highwireExtractor,
  dublinCoreExtractor,
  openGraphExtractor,
  jsonLdExtractor,
  bibtexExtractor,
  risExtractor,
  coinsExtractor,
];

export function extractStandard(input: ExtractInput): ExtractResult {
  return runExtractors(input, STANDARD_EXTRACTORS);
}
