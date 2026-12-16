// 6.4(PLAN.md 12.3): PDF 한 건의 서지 결정 사슬. DOI → Crossref → LLM(앞 두 쪽 글) → 스캔본이면 외부 모델 OCR → 못 얻으면 건드리지 않는다.
// pdf.js는 서비스 워커에서 돌지 않으므로(V32) 확장 화면에서 돈다. 네트워크·모델·첫 쪽 그림은 밖에서 받는다(시험에서 바꾼다):
// 모델은 llm-run 메시지로 부르는 함수이고, 이 파일은 core/llm을 가져오지 않는다.
// 결과는 닫힌 목록이다. 화면(6.5)이 "Crossref를 켤지"·"잠금 풀기"·"외부 모델 필요"를 한 번만 묻고 나머지 파일에 같은 답을 쓸 수 있게
// 그런 상태는 서지 대신 그 상태를 돌려준다.
import { parseCrossrefWork } from '../extract/standard/crossref';
import type { PaperFields } from '../extract/standard/meta-tags';
import { docKindFromCrossref, isDocKind, type DocKind } from '../model/doc-kind';
import { LLM_PAGE_TEXT_MAX_CHARS } from '../messaging/messages';
import type { CrossrefFetchResult } from '../net/crossref-fetch';
import type { DoiCandidate } from './pdf-text';
import type { PdfReadFailure, PdfReadResult } from './reader';

/** 사용자가 Crossref 조회(DOI를 api.crossref.org로 보냄)를 허락했는가. unknown이면 묻는다(설정 useCrossref가 꺼져 있고 아직 묻지 않음) */
export type CrossrefConsent = 'granted' | 'denied' | 'unknown';

/** LLM 작업의 답(llm-run 응답과 같은 모양). value는 extract-bib의 결과 칸(title·subtitle·authors·year·containerTitle·publisher) */
export type TaskResponse = { ok: true; value: unknown; provider: string } | { ok: false; reason: string };

export interface PageImage {
  mediaType: 'image/jpeg' | 'image/png';
  base64: string;
}

export interface ResolveDeps {
  crossrefConsent: CrossrefConsent;
  crossref(doi: string, signal?: AbortSignal): Promise<CrossrefFetchResult>;
  runTask(
    task: 'pdf-bib' | 'ocr-bib',
    input: { text: string } | { image: PageImage },
    signal?: AbortSignal,
  ): Promise<TaskResponse>;
  /** 자동 보정에서 이미지를 읽을 수 있는 모델이 없으면 OCR 전용 이미지를 만들지 않는다. */
  allowOcr?: boolean;
  /** 첫 쪽 그림(스캔본·깨진 글자 층). 그리지 못하면 null */
  renderFirstPage(signal?: AbortSignal): Promise<PageImage | null>;
}

/**
 * via: 서지를 무엇으로 얻었나(doi: Crossref, text: PDF 글, ocr: 첫 쪽 그림).
 * checked: PDF 글과 맞춰 봤는가. Crossref 제목이 글에 없거나(한국 논문은 Crossref에 영어 제목만 있는 일이 많다) 글이 없어 맞춰 볼 수
 * 없었으면 false, OCR은 늘 false다. 미리보기(6.5)가 "확인 안 됨"으로 보인다.
 */
export type ResolveOutcome =
  | {
      status: 'resolved';
      source: 'crossref' | 'llm';
      via: 'doi' | 'text' | 'ocr';
      checked: boolean;
      fields: PaperFields;
      provider?: string;
      /** 자료 유형(6.6 규칙 분류). Crossref type이나 모델의 답. 모르면 없다 */
      kind?: DocKind;
    }
  | { status: 'needs-crossref-consent'; doi: string }
  | { status: 'needs-external-model'; reason: string }
  | { status: 'locked' }
  | { status: 'unresolved'; reason: UnresolvedReason; detail?: string };

/** quota: 외부 모델 사용 한도에 걸려 보내지 않았다(6.6b). 기억하지 않고, 내장 모델로 넘기지도 않는다 */
export type UnresolvedReason = 'read-failed' | 'render-failed' | 'llm-failed' | 'no-result' | 'aborted' | 'quota';

/** 한 파일에서 Crossref에 물어볼 DOI 후보 수(1쪽에 참고문헌 DOI가 섞일 수 있어 맞지 않으면 다음 후보를 본다) */
export const MAX_CROSSREF_CANDIDATES = 3;

/** 모델 쪽 이유 중 "외부 모델이 있어야 하는" 것(설정 안 됨·권한 없음·내장이 한국어 거부·내장 없음·이미지 못 받음) */
const NEEDS_EXTERNAL = new Set(['not-configured', 'no-permission', 'unsupported-language', 'unsupported', 'no-vision']);

/** 맞춰 보기용: 호환 형태, 소문자, 글자·숫자만(줄 바꿈·띄어쓰기·문장부호·줄 끝 하이픈 차이를 없앤다) */
export function matchForm(value: string): string {
  return value
    .replace(/<[^>]*>/g, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/** Crossref 제목(본제목)이 PDF 글에 있는가. 너무 짧은 제목은 우연히 맞을 수 있어 맞춰 보지 않는다(false) */
export function titleInText(title: string, text: string): boolean {
  const needle = matchForm(title);
  return needle.length >= 6 && matchForm(text).includes(needle);
}

/** 글로 맞춰 볼 수 없을 때도 믿는 DOI: 문서 정보(XMP·문서 속성)나 1쪽의 "DOI" 라벨 붙은 것 */
const trusted = (candidate: DoiCandidate) =>
  candidate.source !== 'text' || (candidate.labelled && candidate.page === 1);

const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** LLM 작업 결과 칸 → 논문 메타데이터 이름(extract-bib의 estimateFieldsOf와 같은 대응. core/llm을 가져오지 않으려고 여기 둔다) */
export function fieldsFromTask(value: unknown): PaperFields {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const fields: PaperFields = {};
  if (str(record.title)) fields.titleMain = str(record.title);
  if (str(record.subtitle)) fields.titleSub = str(record.subtitle);
  const authors = Array.isArray(record.authors) ? record.authors.filter((a): a is string => !!str(a)) : [];
  if (authors.length) fields.authors = authors;
  if (str(record.year)) fields.year = str(record.year);
  if (str(record.containerTitle)) fields.journalName = str(record.containerTitle);
  if (str(record.publisher)) fields.publisher = str(record.publisher);
  return fields;
}

function kindOf(value: object): { kind?: DocKind } {
  const type = (value as { type?: unknown }).type;
  return isDocKind(type) ? { kind: type } : {};
}

function failure(reason: string): ResolveOutcome {
  if (reason === 'aborted') return { status: 'unresolved', reason: 'aborted' };
  if (reason === 'locked') return { status: 'locked' };
  if (reason === 'quota') return { status: 'unresolved', reason: 'quota' };
  if (NEEDS_EXTERNAL.has(reason)) return { status: 'needs-external-model', reason };
  return { status: 'unresolved', reason: 'llm-failed', detail: reason };
}

export async function resolveBib(
  read: PdfReadResult,
  deps: ResolveDeps,
  signal?: AbortSignal,
): Promise<ResolveOutcome> {
  if (!read.ok) {
    const reason: PdfReadFailure = read.reason;
    return reason === 'aborted'
      ? { status: 'unresolved', reason: 'aborted' }
      : { status: 'unresolved', reason: 'read-failed', detail: reason };
  }
  const aborted = (): ResolveOutcome | null => (signal?.aborted ? { status: 'unresolved', reason: 'aborted' } : null);
  const text = read.pages.join('\n');
  const hasText = read.textStatus === 'text';

  // 1. DOI → Crossref
  const candidates = read.doiCandidates.slice(0, MAX_CROSSREF_CANDIDATES);
  if (candidates.length && deps.crossrefConsent === 'unknown')
    return { status: 'needs-crossref-consent', doi: (candidates[0] as DoiCandidate).doi };
  if (candidates.length && deps.crossrefConsent === 'granted') {
    const language = /[가-힣]/.test(text) ? 'ko' : 'en';
    let unchecked: { fields: PaperFields; kind?: DocKind } | null = null;
    for (const candidate of candidates) {
      const stop = aborted();
      if (stop) return stop;
      const result = await deps.crossref(candidate.doi, signal);
      if (!result.ok) {
        if (result.reason === 'aborted') return { status: 'unresolved', reason: 'aborted' };
        // 요청 한도에 걸리면 이 파일의 남은 후보도 묻지 않는다(묶음 전체는 부르는 쪽이 멈춘다)
        if (result.reason === 'rate-limited') break;
        continue;
      }
      const work = parseCrossrefWork(result.payload, language);
      if (!work.titleMain) continue;
      const fields: PaperFields = { ...work, doi: candidate.doi };
      const kind = docKindFromCrossref((result.payload as { message?: { type?: unknown } } | null)?.message?.type);
      const typed = kind ? { kind } : {};
      // 깨진 글자 층이어도 읽히는 부분에 제목이 있으면 맞는 것으로 본다(글이 비었으면 맞을 수 없다)
      if (titleInText(work.titleMain, text))
        return { status: 'resolved', source: 'crossref', via: 'doi', checked: true, fields, ...typed };
      if (!unchecked && trusted(candidate)) unchecked = { fields, ...typed };
    }
    if (unchecked) return { status: 'resolved', source: 'crossref', via: 'doi', checked: false, ...unchecked };
  }

  // 2. LLM: 글이 있으면 앞 두 쪽 글, 스캔본·깨진 글자 층이면 첫 쪽 그림(외부 모델만)
  const stop = aborted();
  if (stop) return stop;
  const doi = read.doi ? { doi: read.doi } : {};
  if (hasText) {
    // 첫 표제가 발간사인 발췌본에는 책 표지가 없다. 뒤쪽 조사 경위나 서명으로 이름을 바꾸지 않는다.
    const firstHeading = text.trimStart().split(/\r?\n/, 1)[0]?.normalize('NFKC').replace(/\s/g, '');
    if (firstHeading && /^(?:발간사(?:\(發刊辭\))?|發刊辭|발간의글|발간의말|발행사(?:\(發行辭\))?)$/.test(firstHeading))
      return { status: 'unresolved', reason: 'no-result' };
    // 작업이 프롬프트에 넣는 만큼만 보낸다(글이 아주 많은 쪽이면 메시지 관문의 입력 상한을 넘어 답이 오지 않는다)
    const response = await deps.runTask('pdf-bib', { text: text.slice(0, LLM_PAGE_TEXT_MAX_CHARS) }, signal);
    if (!response.ok) return failure(response.reason);
    if (!response.value || typeof response.value !== 'object') return { status: 'unresolved', reason: 'no-result' };
    const fields = fieldsFromTask(response.value);
    if (!fields.titleMain && !fields.authors) return { status: 'unresolved', reason: 'no-result' };
    return {
      status: 'resolved',
      source: 'llm',
      via: 'text',
      checked: true,
      fields: { ...fields, ...doi },
      provider: response.provider,
      ...kindOf(response.value),
    };
  }
  if (deps.allowOcr === false) return failure('not-configured');
  const image = await deps.renderFirstPage(signal);
  if (signal?.aborted) return { status: 'unresolved', reason: 'aborted' };
  if (!image) return { status: 'unresolved', reason: 'render-failed' };
  const response = await deps.runTask('ocr-bib', { image }, signal);
  if (!response.ok) return failure(response.reason);
  if (!response.value || typeof response.value !== 'object') return { status: 'unresolved', reason: 'no-result' };
  const fields = fieldsFromTask(response.value);
  if (!fields.titleMain && !fields.authors) return { status: 'unresolved', reason: 'no-result' };
  return {
    status: 'resolved',
    source: 'llm',
    via: 'ocr',
    checked: false,
    fields: { ...fields, ...doi },
    provider: response.provider,
    ...kindOf(response.value),
  };
}

/**
 * 묶음(폴더 하나)에서 같이 쓰는 Crossref 조회: 같은 DOI는 한 번만 묻고, 요청 한도(429)에 한 번 걸리면 남은 파일은 묻지 않는다.
 * 동시에 하나만 보낸다(공개 API 예의).
 */
export function createCrossrefSession(
  fetchWork: (doi: string, signal?: AbortSignal) => Promise<CrossrefFetchResult>,
): (doi: string, signal?: AbortSignal) => Promise<CrossrefFetchResult> {
  const cache = new Map<string, CrossrefFetchResult>();
  let limited = false;
  let queue: Promise<unknown> = Promise.resolve();
  return (doi, signal) => {
    const key = doi.toLowerCase();
    const run = async (): Promise<CrossrefFetchResult> => {
      const cached = cache.get(key);
      if (cached) return cached;
      if (limited) return { ok: false, reason: 'rate-limited' };
      const result = await fetchWork(doi, signal);
      if (!result.ok && result.reason === 'rate-limited') limited = true;
      // 중단·시간 초과는 다음에 다시 물을 수 있게 담지 않는다
      if (result.ok || result.reason === 'not-found' || result.reason === 'invalid-doi') cache.set(key, result);
      return result;
    };
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };
}
