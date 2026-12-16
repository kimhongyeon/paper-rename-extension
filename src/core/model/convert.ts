// 기존 두 확장의 메타데이터를 공통 서지 모델(BibItem)로 바꾼다 (PLAN.md 9.1, 3.2).
// - 논문: legacy metadata.ts가 만드는 모양(authors[], titleMain, titleSub, journalName, …, thesis*)
// - 보고서: 보고서 콘텐츠 스크립트가 만드는 컨텍스트(reportTitle, year, agency, permitNumber, …)
// 값은 다듬지 않고 옮긴다(앞뒤 공백만 뗀다). 빈 값은 필드를 만들지 않는다.
import type { BibItem, IssuedDate, ItemType, Name } from './bib-item';

/** legacy 논문 메타데이터의 모양(쓰는 필드만) */
export interface PaperMetadataLike {
  authors?: unknown;
  titleMain?: unknown;
  titleSub?: unknown;
  journalName?: unknown;
  volume?: unknown;
  issue?: unknown;
  publisher?: unknown;
  year?: unknown;
  pageFirst?: unknown;
  pageLast?: unknown;
  doi?: unknown;
  pageUrl?: unknown;
  thesisInstitution?: unknown;
  thesisDept?: unknown;
  thesisDegree?: unknown;
  /** 페이지 글의 언어(4.4) */
  language?: unknown;
}

/** 보고서 컨텍스트의 모양(쓰는 필드만) */
export interface ReportContextLike {
  reportTitle?: unknown;
  year?: unknown;
  agency?: unknown;
  permitNumber?: unknown;
  siteName?: unknown;
  province?: unknown;
  district?: unknown;
  submittedDate?: unknown;
  sequenceNumber?: unknown;
  attachmentTitle?: unknown;
  pageUrl?: unknown;
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim() : '';
}

function setIf<K extends keyof BibItem>(item: BibItem, key: K, value: BibItem[K] | ''): void {
  if (value === '' || value === undefined) return;
  item[key] = value as BibItem[K];
}

/** 이름 문자열 → Name. 성·이름을 나누지 않고 literal에 통째로 둔다(추측하지 않는다). */
export function namesFrom(value: unknown): Name[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return list
    .map(text)
    .filter(Boolean)
    .map((literal) => ({ literal }));
}

/** "2023", "2023-05-01", "2023.5.1" 같은 값에서 연·월·일을 읽는다. 4자리 연도가 없으면 undefined. */
export function issuedFrom(value: unknown): IssuedDate | undefined {
  const raw = text(value);
  const match = raw.match(/(\d{4})(?:\s*[-./년]\s*(\d{1,2})(?:\s*[-./월]\s*(\d{1,2}))?)?/);
  if (!match) return undefined;
  const issued: IssuedDate = { year: Number(match[1]) };
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month >= 1 && month <= 12) {
    issued.month = month;
    if (day >= 1 && day <= 31) issued.day = day;
  }
  return issued;
}

/** pageFirst·pageLast → "15-42" / "15" */
export function pageFrom(first: unknown, last: unknown): string {
  const start = text(first);
  const end = text(last);
  if (!start) return '';
  return end && end !== start ? `${start}-${end}` : start;
}

/**
 * 학위논문인가. 기존 판정(citation.isThesis)과 같다: 수여 기관이나 학위가 있거나, 발행기관 문구에 "학위논문"이 있다.
 * 9.1: 판정 결과는 type === 'thesis'로 담고, 이후에는 문자열 검사를 하지 않는다.
 */
export function looksLikeThesis(meta: PaperMetadataLike): boolean {
  return Boolean(text(meta.thesisInstitution) || text(meta.thesisDegree) || /학위\s*논문/.test(text(meta.publisher)));
}

// legacy citation.formatThesisDegree와 같다: "학위논문"이 들어 있으면 그대로, 박사·석사면 "OO학위논문", 그 밖에는 원문.
// 발행기관 문구("OO대학교 석사학위논문")에서 학위를 다시 뽑지 않는다(파일명에 학위가 두 번 나온다).
export function thesisGenre(degree: string): string {
  if (!degree) return '';
  if (/학위\s*논문/.test(degree)) return degree;
  if (/박사/.test(degree)) return '박사학위논문';
  if (/석사/.test(degree)) return '석사학위논문';
  return degree;
}

export function paperTypeOf(meta: PaperMetadataLike): ItemType {
  if (looksLikeThesis(meta)) return 'thesis';
  if (text(meta.journalName)) return 'article-journal';
  return 'unknown';
}

/** legacy 논문 메타데이터 → BibItem */
export function fromPaperMetadata(meta: PaperMetadataLike | null | undefined): BibItem {
  const source = meta || {};
  const type = paperTypeOf(source);
  const item: BibItem = { type };
  setIf(item, 'title', text(source.titleMain));
  setIf(item, 'subtitle', text(source.titleSub));
  const author = namesFrom(source.authors);
  if (author.length) item.author = author;
  const issued = issuedFrom(source.year);
  if (issued) item.issued = issued;
  setIf(item, 'containerTitle', text(source.journalName));
  setIf(item, 'volume', text(source.volume));
  setIf(item, 'issue', text(source.issue));
  setIf(item, 'page', pageFrom(source.pageFirst, source.pageLast));
  setIf(item, 'DOI', text(source.doi));
  setIf(item, 'URL', text(source.pageUrl));
  setIf(item, 'language', text(source.language));
  if (type === 'thesis') {
    // 학위논문은 수여 기관이 발행기관이다. 수여 기관이 따로 없으면 발행기관 문구를 그대로 둔다.
    setIf(item, 'publisher', text(source.thesisInstitution) || text(source.publisher));
    setIf(item, 'department', text(source.thesisDept));
    setIf(item, 'genre', thesisGenre(text(source.thesisDegree)));
  } else {
    setIf(item, 'publisher', text(source.publisher));
  }
  return item;
}

/** 보고서 컨텍스트 → BibItem(type 'report'). reportTitle → title, agency → publisher. */
export function fromReportContext(context: ReportContextLike | null | undefined): BibItem {
  const source = context || {};
  const item: BibItem = { type: 'report' };
  setIf(item, 'title', text(source.reportTitle));
  const issued = issuedFrom(source.year) || issuedFrom(source.submittedDate);
  if (issued) item.issued = { year: issued.year };
  setIf(item, 'publisher', text(source.agency));
  setIf(item, 'permitNumber', text(source.permitNumber));
  setIf(item, 'siteName', text(source.siteName));
  setIf(item, 'province', text(source.province));
  setIf(item, 'district', text(source.district));
  setIf(item, 'submittedDate', text(source.submittedDate));
  setIf(item, 'sequenceNumber', text(source.sequenceNumber));
  setIf(item, 'attachmentTitle', text(source.attachmentTitle));
  setIf(item, 'URL', text(source.pageUrl));
  return item;
}

/** legacy 논문 메타데이터의 모양(toPaperMetadata가 내는 칸). 빈 칸은 만들지 않는다. */
export interface PaperMetadataFields {
  authors?: string[];
  titleMain?: string;
  titleSub?: string;
  journalName?: string;
  volume?: string;
  issue?: string;
  publisher?: string;
  year?: string;
  pageFirst?: string;
  pageLast?: string;
  doi?: string;
  thesisInstitution?: string;
  thesisDept?: string;
  thesisDegree?: string;
  language?: string;
  /** D14: 기술 보고서(citation_technical_report_*)로 표시된 자료. 다운로드 이름만 이것을 보고 보고서 프리셋을 쓴다(fromPaperMetadata의 유형은 바꾸지 않는다). */
  documentType?: 'report';
}

function nameText(name: Name): string {
  return (name.literal || [name.given, name.family].filter(Boolean).join(' ')).trim();
}

/**
 * BibItem → legacy 논문 메타데이터 (4.3). 추출 파이프라인의 결과를 콘텐츠 스크립트·백그라운드·팝업이 주고받는 모양으로 되돌린다.
 * 학위논문은 publisher·department·genre를 thesisInstitution·thesisDept·thesisDegree로 두고, publisher는 legacy 표 라벨처럼
 * "기관 학과 학위"로 이어 붙인다. fromPaperMetadata로 다시 바꾸면 같은 BibItem이 된다(파일명·인용이 달라지지 않는다). 보고서(type 'report')만 예외로 documentType 표시로 남고 되돌리면 'unknown'이다(D14: 다운로드 이름만 보고서 프리셋을 쓴다).
 */
export function toPaperMetadata(item: BibItem): PaperMetadataFields {
  const out: PaperMetadataFields = {};
  const set = <K extends keyof PaperMetadataFields>(key: K, value: PaperMetadataFields[K] | ''): void => {
    if (value === '' || value === undefined) return;
    out[key] = value as PaperMetadataFields[K];
  };
  const authors = (item.author || []).map(nameText).filter(Boolean);
  if (authors.length) out.authors = authors;
  set('titleMain', text(item.title));
  set('titleSub', text(item.subtitle));
  set('journalName', text(item.containerTitle));
  set('volume', text(item.volume));
  set('issue', text(item.issue));
  if (item.issued?.year) out.year = String(item.issued.year);
  const page = text(item.page);
  if (page) {
    const [first = '', last = ''] = page.split('-').map((part) => part.trim());
    set('pageFirst', first);
    set('pageLast', last);
  }
  set('doi', text(item.DOI));
  set('language', text(item.language));
  if (item.type === 'report') out.documentType = 'report';
  if (item.type === 'thesis') {
    const institution = text(item.publisher);
    const department = text(item.department);
    const degree = text(item.genre);
    set('thesisInstitution', institution);
    set('thesisDept', department);
    set('thesisDegree', degree);
    set('publisher', [institution, department, degree].filter(Boolean).join(' '));
  } else {
    set('publisher', text(item.publisher));
  }
  return out;
}
