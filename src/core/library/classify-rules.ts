// 폴더 정리의 규칙 분류(PLAN.md 12.4 4번, 6.6). 순수 함수만 둔다.
// - 폴더 이름 한 조각을 연도(`2024`, `2024년`)·자료 유형(`논문`·`학위논문`·`보고서`·`thesis` …)·그 밖(주제 폴더)으로 나눈다.
// - 경로의 **모든 조각**이 규칙 조각이고 파일과 맞는 폴더만 후보다. 가장 깊은 후보가 대상이고, 같은 깊이에 둘 이상이면 고르지 않는다.
// - 주제 폴더(그 밖 조각이 있는 경로)는 대상으로 삼지 않는다(6.7 LLM 분류의 몫).
// - 이미 주제 폴더에 있는 파일은 제안만 하고 기본으로 고르지 않는다(사용자가 정리해 둔 것일 수 있다).
// - 모르는 값은 어긋남이 아니다: 지금 폴더의 규칙 조각 중 파일과 확실히 어긋나는 것이 없으면(연도·유형을 모르는 경우 포함) 지금 폴더가
//   "맞을 수 있는" 폴더이고, 그때는 그 아래(더 깊은 곳)로만 옮긴다. 유형은 선택 값이라 자주 빠진다(모델이 안 내거나 목록 밖 값).
// - 새 폴더(기본 꺼짐): 맞는 폴더 아래(없으면 고른 폴더)에 연도 폴더가 이미 있는데 그 연도만 없을 때만 그 연도 폴더를 만든다.
import type { DocKind } from '../model/doc-kind';

import { excavationTitle } from '../model/report-category';

type FilingKind = DocKind | 'excavation';
export type Segment = { kind: 'year'; year: string } | { kind: 'type'; type: FilingKind } | { kind: 'other' };

/** 자료 유형 폴더 이름(NFC·소문자로 비교) */
export const TYPE_FOLDER_NAMES: Record<Exclude<FilingKind, 'other'>, readonly string[]> = {
  article: ['논문', '학술논문', '학술지논문', '저널', 'paper', 'papers', 'article', 'articles', 'journal', 'journals'],
  thesis: [
    '학위논문',
    '석사논문',
    '박사논문',
    '석사학위논문',
    '박사학위논문',
    'thesis',
    'theses',
    'dissertation',
    'dissertations',
  ],
  report: [
    '보고서',
    '일반보고서',
    '기타보고서',
    '조사보고서',
    '연구보고서',
    'report',
    'reports',
    'generalreports',
    'otherreports',
  ],
  excavation: [
    '발굴조사보고서',
    '발굴보고서',
    'excavationreport',
    'excavationreports',
    'archaeologicalexcavationreports',
  ],
  book: ['단행본', '책', '도서', 'book', 'books'],
};

const TYPE_BY_NAME = new Map<string, FilingKind>(
  Object.entries(TYPE_FOLDER_NAMES).flatMap(([type, names]) => names.map((name) => [name, type as FilingKind])),
);

export function segmentOf(name: string): Segment {
  const text = name.normalize('NFC').trim().toLowerCase();
  const year = text.match(/^((?:19|20)\d{2})년?$/);
  if (year) return { kind: 'year', year: year[1] as string };
  const type = TYPE_BY_NAME.get(text.replace(/\s+/g, ''));
  return type ? { kind: 'type', type } : { kind: 'other' };
}

export interface FolderRef {
  key: string;
  dirPath: readonly string[];
}

export interface ClassifyItem {
  /** 파일이 있는 폴더 */
  dirPath: readonly string[];
  year?: string;
  kind?: DocKind;
  title?: unknown;
  subtitle?: unknown;
}

export const filingKind = (item: ClassifyItem) =>
  item.kind === 'report' && excavationTitle(item.title, item.subtitle) ? 'excavation' : item.kind;

export type RuleDecision =
  /** 지금 폴더가 이미 맞다 */
  | { status: 'stay' }
  /** 맞는 폴더가 없다(연도·유형을 모르거나 그런 폴더가 없다) */
  | { status: 'none' }
  /** 같은 깊이의 폴더 여럿이 맞는다(사용자가 고른다) */
  | { status: 'ambiguous'; keys: string[] }
  | {
      status: 'move';
      key: string;
      /** 대상 경로가 맞춘 것(연도·유형) */
      by: ('year' | 'type')[];
      /** 기본으로 고를지(주제 폴더에 있던 파일은 고르지 않는다) */
      preselect: boolean;
    }
  | { status: 'create'; parentKey: string; name: string; preselect: boolean };

/** 확실히 어긋나는 조각이 없다(모르는 값은 어긋나지 않는다). 주제 조각은 규칙으로 맞출 수 없다 */
export const compatible = (segments: readonly Segment[], item: ClassifyItem) =>
  segments.every(
    (segment) =>
      (segment.kind === 'year' && (item.year === undefined || segment.year === item.year)) ||
      (segment.kind === 'type' && (item.kind === undefined || segment.type === filingKind(item))),
  );

const fits = (segments: Segment[], item: ClassifyItem) =>
  segments.every(
    (segment) =>
      (segment.kind === 'year' && segment.year === item.year) ||
      (segment.kind === 'type' && segment.type === filingKind(item)),
  );

export function classifyByRules(
  folders: readonly FolderRef[],
  item: ClassifyItem,
  options: { createYearFolders?: boolean } = {},
): RuleDecision {
  const segmentsOf = (path: readonly string[]) => path.map(segmentOf);
  const here = segmentsOf(item.dirPath);
  const inTopic = here.some((segment) => segment.kind === 'other');
  // 지금 폴더가 맞을 수 있으면 그 아래만 본다(고른 폴더 자체는 늘 맞을 수 있다)
  const stayable = compatible(here, item);
  const prefix = item.dirPath.join('/');
  const below = (folder: FolderRef) =>
    !stayable ||
    (folder.dirPath.length > item.dirPath.length && folder.dirPath.slice(0, item.dirPath.length).join('/') === prefix);
  // 지금 폴더 아래라면 지금 폴더까지의 조각은 이미 받아들인 것으로 보고 더 깊은 조각만 맞춘다(`논문/` 안의 유형 모르는 파일 → `논문/2024/`)
  const candidates = folders.filter(
    (folder) =>
      folder.dirPath.length > 0 &&
      below(folder) &&
      fits(segmentsOf(stayable ? folder.dirPath.slice(item.dirPath.length) : folder.dirPath), item),
  );
  const depth = Math.max(0, ...candidates.map((folder) => folder.dirPath.length));
  const deepest = candidates.filter((folder) => folder.dirPath.length === depth);
  const currentKey = item.dirPath.join('/');

  if (deepest.length > 1) {
    return deepest.some((folder) => folder.key === currentKey)
      ? { status: 'stay' }
      : { status: 'ambiguous', keys: deepest.map((folder) => folder.key).sort() };
  }
  const best = deepest[0];

  // 새 연도 폴더: 맞는 폴더(없으면 고른 폴더) 아래에 연도 폴더가 이미 있는데 이 연도만 없을 때
  // 새 폴더 이름은 서지에서 온 값이다: 네 자리 연도 모양일 때만 만든다(구분자·상위 폴더 같은 이름이 폴더 이름이 되지 않게)
  if (options.createYearFolders && item.year && /^(?:19|20)\d{2}$/.test(item.year)) {
    const base = best?.dirPath ?? (stayable ? item.dirPath : []);
    const baseKey = base.join('/');
    const hasYear = (segments: Segment[]) => segments.some((segment) => segment.kind === 'year');
    const children = folders.filter(
      (folder) =>
        folder.dirPath.length === base.length + 1 && folder.dirPath.slice(0, base.length).join('/') === baseKey,
    );
    const yearChildren = children.filter((folder) => segmentOf(folder.dirPath[base.length] as string).kind === 'year');
    if (!hasYear(segmentsOf(base)) && yearChildren.length > 0) {
      // 그 연도 폴더가 이미 있으면 그것이 best였을 것이므로(지금 폴더도 스캔에 있다) 여기 오면 없는 폴더다
      return { status: 'create', parentKey: baseKey, name: item.year, preselect: !inTopic };
    }
  }

  if (!best) return stayable && item.dirPath.length > 0 ? { status: 'stay' } : { status: 'none' };
  if (best.key === currentKey) return { status: 'stay' };
  const by = [...new Set(segmentsOf(best.dirPath).map((segment) => segment.kind as 'year' | 'type'))];
  return { status: 'move', key: best.key, by, preselect: !inTopic };
}
