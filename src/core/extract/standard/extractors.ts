// 표준 추출기 (PLAN.md 10.1, 4.2): 표준 파서의 결과(legacy 논문 메타데이터 모양)를 출처가 붙은 서지로 바꾼다.
// - 한 출처에 추출기 하나: highwire(citation_*), dublin-core, opengraph(일반 SEO 태그 포함), json-ld, bibtex, ris, coins.
// - DOI: citation_doi는 highwire, DC.Identifier·dc.identifier·doi 메타 태그는 dublin-core가 낸다.
//   doi.org 링크에서 찾는 것은 휴리스틱이라 4.3의 heuristic 추출기가 맡는다.
// - 자료 유형은 출처가 학위논문임을 보일 때만 'thesis'로 내고, 그 밖에는 'unknown'이다(학술지명이 있다고 학술지 논문이라 단정하지 않는다).
//   병합에서 'unknown'은 아는 유형을 지우지 않는다(core/model/merge).
// 아직 런타임에 연결하지 않았다. legacy metadata의 extractFromDocument는 4.3이 끝날 때 이 추출기들로 바꾼다.
import { fromPaperMetadata, looksLikeThesis, type PaperMetadataLike } from '../../model/convert';
import { toSourced, type FieldSource, type SourcedBibItem } from '../../model/bib-item';
import { metaContent } from '../ko-text';
import { runExtractors, type ExtractResult } from '../pipeline';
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
import { parseDublinCoreMetaTags, parseHighwireMetaTags, parseOpenGraphMetaTags, type PaperFields } from './meta-tags';

/** 표준 출처의 기본 확신도(같은 순위끼리 겨룰 일이 없어 지금은 모두 같다) */
export const STANDARD_CONFIDENCE = 0.9;

/** 파서 결과 → 출처가 붙은 서지 */
export function sourcedFromFields(
  fields: PaperFields,
  source: FieldSource,
  confidence = STANDARD_CONFIDENCE,
): SourcedBibItem | null {
  if (!fields || !Object.keys(fields).length) return null;
  const item = fromPaperMetadata(fields as PaperMetadataLike);
  item.type = fields[COINS_THESIS] === true || looksLikeThesis(fields as PaperMetadataLike) ? 'thesis' : 'unknown';
  return toSourced(item, source, confidence);
}

function withDoi(fields: PaperFields, doi: string): PaperFields {
  return doi ? { ...fields, doi } : fields;
}

export const highwireExtractor: Extractor = {
  id: 'highwire',
  extract: ({ document }) =>
    sourcedFromFields(
      withDoi(
        parseHighwireMetaTags(document),
        normalizeDoi(metaContent(document, ["meta[name='citation_doi']", "meta[property='citation_doi']"])),
      ),
      'highwire',
    ),
};

export const dublinCoreExtractor: Extractor = {
  id: 'dublin-core',
  extract: ({ document }) =>
    sourcedFromFields(
      withDoi(
        parseDublinCoreMetaTags(document),
        normalizeDoi(
          metaContent(document, ["meta[name='DC.Identifier.DOI']", "meta[name='dc.identifier']", "meta[name='doi']"]),
        ),
      ),
      'dublin-core',
    ),
};

export const openGraphExtractor: Extractor = {
  id: 'opengraph',
  extract: ({ document }) => sourcedFromFields(parseOpenGraphMetaTags(document), 'opengraph'),
};

export const jsonLdExtractor: Extractor = {
  id: 'json-ld',
  extract: ({ document }) => sourcedFromFields(parseJsonLd(document), 'json-ld'),
};

/** BibTeX와 RIS는 페이지에 있는 내보내기 블록 하나를 각자 자기 형식일 때만 읽는다(legacy parseCitationExport와 같은 판정). */
export const bibtexExtractor: Extractor = {
  id: 'bibtex',
  extract: ({ document }) => {
    const text = findCitationExportText(document);
    return BIBTEX_ENTRY_PATTERN.test(text) ? sourcedFromFields(parseBibtex(text), 'bibtex') : null;
  },
};

export const risExtractor: Extractor = {
  id: 'ris',
  extract: ({ document }) => {
    const text = findCitationExportText(document);
    return !BIBTEX_ENTRY_PATTERN.test(text) && RIS_ENTRY_PATTERN.test(text)
      ? sourcedFromFields(parseRis(text), 'ris')
      : null;
  },
};

export const coinsExtractor: Extractor = {
  id: 'coins',
  extract: ({ document }) => sourcedFromFields(parseCoins(document), 'coins'),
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
