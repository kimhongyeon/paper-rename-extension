// 논문 서지의 주고받는 모양(콘텐츠 스크립트·백그라운드·팝업)과 정리. 원본: legacy-paper/src/metadata.js의 blankMetadata·normalizeMetadata
// (4.14에 src/legacy에서 타입을 붙여 옮김, 본문 그대로).
import { PAPER_SOURCES } from '../config/sources';
import type { PaperMetadataFields } from '../model/convert';
import { adapterByLegacySource } from '../sites/adapter-match';
import type { AdapterField } from '../sites/adapter';
import { cleanValue, isMetadataUiLabel, normalizeSpaces, uniqueValues } from './text';
import { textRulesFor } from './text-rules';

/** 논문 서지. 빈 칸은 ''이고, 저자는 늘 목록이다(blankMetadata). */
export interface PaperMetadata extends PaperMetadataFields {
  authors: string[];
  titleMain: string;
  titleSub: string;
  journalName: string;
  volume: string;
  issue: string;
  publisher: string;
  year: string;
  pageFirst: string;
  pageLast: string;
  originalFilename: string;
  source: string;
  pageUrl: string;
  thesisInstitution: string;
  thesisDept: string;
  thesisDegree: string;
  doi: string;
  /** 4.8: 구글 스칼라가 줄여 보인 칸(팝업이 "일부만"으로 보인다) */
  truncatedFields?: string[];
  /** 5.7: 페이지에 함께 적힌 영어 제목·학술지명·저자별 로마자 이름(core/extract/english-parallel, 영어 인용문용) */
  titleEn?: string;
  journalEn?: string;
  authorsEn?: string[];
  [key: string]: unknown;
}

/** 정리할 때 앞뒤 공백·제어 문자를 지우는 글자 칸 */
const TEXT_KEYS = [
  'titleMain',
  'titleSub',
  'journalName',
  'volume',
  'issue',
  'publisher',
  'year',
  'pageFirst',
  'pageLast',
  'originalFilename',
  'source',
  'pageUrl',
  'thesisInstitution',
  'thesisDept',
  'thesisDegree',
] as const;

export function blankMetadata(source?: unknown, pageUrl?: unknown): PaperMetadata {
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
    source: (source as string) || PAPER_SOURCES.UNKNOWN,
    pageUrl: (pageUrl as string) || '',
    thesisInstitution: '',
    thesisDept: '',
    thesisDegree: '',
    doi: '',
  };
}

// 3.12: legacy citation 모듈을 지우면서 쓰던 isThesis를 그대로 옮겼다(같은 동작).
function isThesis(meta: PaperMetadata): boolean {
  return Boolean(
    normalizeSpaces(meta.thesisInstitution) ||
    normalizeSpaces(meta.thesisDegree) ||
    /학위\s*논문/.test(normalizeSpaces(meta.publisher)),
  );
}

/**
 * 서지 정리. 4.4(PLAN.md 10.2): 저자 정리와 학술지 이름 정리는 페이지 글의 언어(language)의 규칙을 쓴다.
 * language가 없으면(4.4 전에 만든 메타데이터) 한국어 규칙이다.
 */
export function normalizeMetadata(meta: unknown): PaperMetadata {
  const input = (meta && typeof meta === 'object' ? meta : {}) as Record<string, unknown>;
  const next = Object.assign(blankMetadata(input.source, input.pageUrl), input) as PaperMetadata;
  const rules = textRulesFor((input.language as string) || 'ko');
  const authors: unknown = next.authors;
  next.authors = Array.isArray(authors) ? authors.map(cleanValue).filter(Boolean) : rules.splitAuthors(authors);
  next.authors = uniqueValues(next.authors.map(rules.cleanAuthorName));
  for (const key of TEXT_KEYS) next[key] = cleanValue(next[key]);
  // 학위논문에는 학술지 칸이 없다. 범용 파서나 citation 태그가 앞서 채운 화면 문구·학술지 값을 지운다.
  if (isThesis(next)) {
    next.journalName = '';
    next.volume = '';
    next.issue = '';
  }
  if (next.journalName) {
    next.journalName = rules.normalizeJournalName(next.journalName);
  }
  if (isMetadataUiLabel(next.volume)) {
    next.volume = '';
  }
  if (isMetadataUiLabel(next.issue)) {
    next.issue = '';
  }
  applyAdapterDefaults(next);
  return next;
}

// 4.6: 사이트 어댑터의 defaults(사이트 고정값)는 정리를 마친 뒤 비어 있는 칸만 채운다(출처 순위로 겨루지 않는다).
const DEFAULT_FIELD_KEYS: Partial<Record<AdapterField, 'publisher' | 'journalName' | 'year'>> = {
  publisher: 'publisher',
  containerTitle: 'journalName',
  year: 'year',
};
function applyAdapterDefaults(next: PaperMetadata): void {
  const adapter = adapterByLegacySource(next.source);
  const defaults = (adapter && adapter.spec.defaults) || {};
  for (const [field, value] of Object.entries(defaults)) {
    const key = DEFAULT_FIELD_KEYS[field as AdapterField];
    if (key && !next[key]) next[key] = value as string;
  }
}
