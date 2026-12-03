// 팝업에서 고친 논문 서지 (PLAN.md 9.5, B11, 3.10).
// 고친 값은 수집한 컨텍스트에 덮어쓰지 않고 따로 둔다. 다시 수집(페이지 클릭)되거나 Crossref가 빈 칸을 채워도
// 사용자의 값이 남게 하려는 것이다. 이름을 지을 때·팝업에 보일 때 이 값을 위에 얹는다(사용자 값이 늘 이긴다:
// 9.1의 출처 순위에서 user가 가장 높다).
// - 열쇠는 탭이 아니라 논문이다(같은 탭에서 다른 논문으로 옮기면 따라가지 않고, 원문 뷰어 탭으로 이어져도 같은 논문이면 쓴다).
// - storage.session에 둔다(서비스 워커가 잠들었다 깨도 남고, 브라우저를 닫으면 사라진다).
// 콘텐츠 스크립트에는 들어가지 않는다(zod를 쓴다).
import { z } from 'zod';

export const USER_EDITS_STORAGE_KEY = 'paperRenameUserEdits';
/** 고친 논문을 몇 개까지 기억하는가(오래된 것부터 지운다) */
export const USER_EDITS_MAX = 50;
const TEXT_MAX = 500;
const AUTHORS_MAX = 50;

/** 팝업에서 고칠 수 있는 legacy 논문 메타데이터 필드 */
export const EDITABLE_PAPER_FIELDS = [
  'authors',
  'titleMain',
  'titleSub',
  'journalName',
  'volume',
  'issue',
  'publisher',
  'year',
  'pageFirst',
  'pageLast',
] as const;
export type EditablePaperField = (typeof EDITABLE_PAPER_FIELDS)[number];

const text = z
  .string()
  .max(TEXT_MAX)
  .transform((value) => value.replace(/\s+/g, ' ').trim());

export const userEditsSchema = z
  .object({
    authors: z.array(text).max(AUTHORS_MAX).optional(),
    titleMain: text.optional(),
    titleSub: text.optional(),
    journalName: text.optional(),
    volume: text.optional(),
    issue: text.optional(),
    publisher: text.optional(),
    year: text.optional(),
    pageFirst: text.optional(),
    pageLast: text.optional(),
  })
  .strict();

export type UserEdits = z.infer<typeof userEditsSchema>;

export interface StoredEdits {
  fields: UserEdits;
  at: number;
}
export type UserEditsMap = Record<string, StoredEdits>;

/** 받은 값을 검사한다. 맞지 않으면 null. 저자 목록의 빈 이름은 뺀다. */
export function parseUserEdits(value: unknown): UserEdits | null {
  const result = userEditsSchema.safeParse(value);
  if (!result.success) return null;
  const edits = result.data;
  if (edits.authors) edits.authors = edits.authors.filter(Boolean);
  return edits;
}

/** 저장소에서 읽은 묶음을 검사한다. 맞지 않는 항목은 버린다. */
export function parseUserEditsMap(value: unknown): UserEditsMap {
  const map: UserEditsMap = Object.create(null);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return map;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!isPaperKey(key) || !entry || typeof entry !== 'object') continue;
    const fields = parseUserEdits((entry as { fields?: unknown }).fields);
    const at = Number((entry as { at?: unknown }).at);
    if (fields && Number.isFinite(at)) map[key] = { fields, at };
  }
  return map;
}

function normalizeDoi(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .toLowerCase();
}

function normalizePageUrl(value: unknown): string {
  try {
    const url = new URL(String(value ?? ''));
    if (!/^https?:$/.test(url.protocol)) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

function normalizeTitle(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, '')
    .toLowerCase()
    .slice(0, 200);
}

/**
 * 논문의 열쇠. 정할 수 없으면 빈 문자열.
 * - DOI가 있으면 DOI 하나로 정한다(논문을 유일하게 가리킨다).
 * - 없으면 사이트의 논문 번호(주소에서, 호스트와 함께) 또는 페이지 주소에 **원래 제목**을 붙인다. 검색 결과 목록에서는
 *   여러 논문이 같은 페이지 주소(목록 주소)를 갖고, 목록 주소에 검색 번호(key 등)가 들어 있으면 논문 번호처럼 보이기도 한다.
 *   제목을 붙여 한 행에서 고친 값이 다른 행의 다운로드에 쓰이지 않게 한다. 제목은 수집한 값(고치기 전)이라 고쳐도 열쇠가
 *   바뀌지 않는다. 다시 수집하면서 제목이 달라지면 고친 값이 따라가지 않는다(다른 논문에 새는 쪽보다 안전하다).
 * @param extractPaperId 주소에서 논문 번호를 꺼내는 함수(core/match/paper-matcher의 것)
 */
export function paperKeyOf(
  context: { pageUrl?: unknown; metadata?: { doi?: unknown; titleMain?: unknown } | null } | null | undefined,
  extractPaperId: (url: string) => string,
): string {
  if (!context) return '';
  const doi = normalizeDoi(context.metadata?.doi);
  if (doi) return `doi:${doi}`.slice(0, 600);
  const pageUrl = normalizePageUrl(context.pageUrl);
  if (!pageUrl) return '';
  const id = extractPaperId(pageUrl);
  const base = id ? `id:${new URL(pageUrl).hostname}:${id}` : `url:${pageUrl}`;
  const title = normalizeTitle(context.metadata?.titleMain);
  return (title ? `${base}|${title}` : base).slice(0, 600);
}

/** 화면이 돌려준 열쇠가 이 모양인가(백그라운드가 준 것을 그대로 돌려받는다) */
export function isPaperKey(key: unknown): key is string {
  return typeof key === 'string' && /^(id|doi|url):/.test(key) && key.length <= 600;
}

/** 묶음에 하나를 넣는다(빈 수정이면 지운다). 상한을 넘으면 오래된 것부터 지운다. 새 객체를 돌려준다. */
export function putUserEdits(map: UserEditsMap, key: string, edits: UserEdits, now: number): UserEditsMap {
  const next: UserEditsMap = Object.assign(Object.create(null), map);
  delete next[key];
  if (Object.keys(edits).length) next[key] = { fields: edits, at: now };
  const keys = Object.keys(next).sort((a, b) => (next[a] as StoredEdits).at - (next[b] as StoredEdits).at);
  for (const old of keys.slice(0, Math.max(0, keys.length - USER_EDITS_MAX))) delete next[old];
  return next;
}

type MetadataLike = Record<string, unknown>;

/**
 * 메타데이터 위에 고친 값을 얹은 사본. 원본은 바꾸지 않는다.
 * legacy 팝업과 같이, 학위논문에서 발행기관이나 학술지·권호를 고치면 학위 필드(기관·학과·학위)를 비운다.
 * 그대로 두면 학위 필드가 고친 발행기관을 가린다.
 */
export function applyUserEdits<T extends MetadataLike>(metadata: T, edits: UserEdits | null | undefined): T {
  if (!edits || !Object.keys(edits).length) return metadata;
  const next: MetadataLike = { ...metadata, ...edits };
  const clearsThesis =
    edits.publisher !== undefined || Boolean(edits.journalName) || Boolean(edits.volume) || Boolean(edits.issue);
  if (clearsThesis) {
    next.thesisInstitution = '';
    next.thesisDept = '';
    next.thesisDegree = '';
  }
  return next as T;
}

/** 필드 값이 어디서 왔는가(팝업 표시용). 9.1의 출처 중 지금 알 수 있는 것만: 페이지·Crossref·AI 추정(5.4)·사용자 */
export type DisplaySource = 'page' | 'crossref' | 'llm' | 'user';

/**
 * 고칠 수 있는 필드마다의 출처. 값이 빈 필드는 넣지 않는다.
 * 추출기가 필드별 출처를 아직 기록하지 않으므로(4단계), 수집한 값은 모두 'page'다.
 */
export function fieldSources(
  metadata: MetadataLike,
  edits: UserEdits | null | undefined,
  /** AI 추정으로 채운 칸(core/match/llm-estimates의 applyLlmEstimates가 돌려준 것) */
  llmFilled: readonly EditablePaperField[] = [],
): Partial<Record<EditablePaperField, DisplaySource>> {
  const crossref = new Set(Array.isArray(metadata.crossrefFields) ? (metadata.crossrefFields as string[]) : []);
  const sources: Partial<Record<EditablePaperField, DisplaySource>> = {};
  for (const field of EDITABLE_PAPER_FIELDS) {
    if (edits && edits[field] !== undefined) {
      sources[field] = 'user';
      continue;
    }
    const value = metadata[field];
    const empty = Array.isArray(value) ? value.length === 0 : !String(value ?? '').trim();
    if (empty) continue;
    sources[field] = llmFilled.includes(field) ? 'llm' : crossref.has(field) ? 'crossref' : 'page';
  }
  return sources;
}

/**
 * 사이트가 줄여 보여 일부만 읽은 필드(4.8, 구글 스칼라의 "…"). 팝업이 "일부만"으로 표시해 확인을 맡긴다.
 * 고친 필드는 빼지 않는다(부르는 쪽이 출처가 '사용자'인 필드에는 표시하지 않는다).
 */
export function truncatedFields(metadata: MetadataLike): ReadonlySet<EditablePaperField> {
  const listed = Array.isArray(metadata.truncatedFields) ? (metadata.truncatedFields as unknown[]) : [];
  return new Set(
    EDITABLE_PAPER_FIELDS.filter((field) => {
      const value = metadata[field];
      const empty = Array.isArray(value) ? value.length === 0 : !String(value ?? '').trim();
      return listed.includes(field) && !empty;
    }),
  );
}
