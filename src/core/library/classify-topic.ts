// 폴더 정리의 주제 폴더 분류(PLAN.md 12.4 4번, 6.7). 모델 부르기(runTask)는 넘겨받고, 나머지는 순수하다.
// - 주제 폴더: 스캔한 폴더 중 경로에 주제 조각(연도·자료 유형이 아닌 이름)이 있는 것. 모델은 이 목록의 ID만 고를 수 있다.
// - 넣는 파일: 서지(제목)를 얻었고 아직 주제 폴더 밖에 있는 파일(사용자 결정 2026-12-06). 주제 폴더에 넣어 둔 파일은 묻지 않는다.
// - 모델이 고른 폴더도 그 파일의 연도·유형과 확실히 어긋나는 규칙 조각이 있으면 버린다(모르는 값은 어긋남이 아니다, 6.6과 같다).
// - 규칙 결정과 합치기: 규칙이 옮길 곳을 못 정했으면(none·stay·ambiguous) 주제 폴더, 규칙이 옮길 곳을 정했으면
//   주제 폴더가 그 아래(더 구체적)일 때만 주제 폴더. 주제 제안은 기본으로 고르지 않는다(사용자 결정).
// - 묶음(파일 20개, JSON 상한 안)마다 부르고, 처음 실패에서 멈춘다(남은 묶음을 보내지 않는다).
import {
  CLASSIFY_TOPIC_NAME,
  TOPIC_BATCH_FILES,
  TOPIC_MAX_FOLDERS,
  TOPIC_SAMPLES_PER_FOLDER,
  type ClassifyTopicInput,
  type TopicPick,
} from '../llm/tasks/classify-topic';
import { PAYLOAD_LIMITS } from '../messaging/guard';
import type { TaskResponse } from '../pdf/resolve-bib';
import { compatible, segmentOf, type ClassifyItem, type FolderRef, type RuleDecision } from './classify-rules';

/** 주제 폴더로 옮기자는 결정(규칙 결정과 같은 move 모양 + 근거) */
export interface TopicMove {
  status: 'move';
  key: string;
  by: ['topic'];
  preselect: false;
  reason: string;
}

export type FolderDecision = RuleDecision | TopicMove;

export interface TopicFolder extends FolderRef {
  samples: readonly string[];
}

export interface TopicFile extends ClassifyItem {
  id: string;
  title: string;
  subtitle?: string;
  journal?: string;
}

const isTopicPath = (path: readonly string[]) => path.some((name) => segmentOf(name).kind === 'other');

/** 주제 폴더(고른 폴더 자체는 빼고) */
export const topicFolders = <T extends TopicFolder>(folders: readonly T[]): T[] =>
  folders.filter((folder) => isTopicPath(folder.dirPath));

/** 분류에 넣을 파일인가: 제목이 있고 주제 폴더 밖 */
export const wantsTopic = (file: Pick<TopicFile, 'dirPath' | 'title'>) =>
  file.title.trim().length > 0 && !isTopicPath(file.dirPath);

/** 폴더 목록이 바뀌면 다시 묻는다(화면의 기억 열쇠) */
export const topicSignature = (folders: readonly TopicFolder[]) =>
  folders.map((folder) => `${folder.key}\u0000${folder.samples.join('\u0001')}`).join('\u0002');

const cut = (value: string | undefined, max: number) => (value ? value.slice(0, max) : undefined);

export interface TopicBatch {
  input: ClassifyTopicInput;
  /** 입력의 파일 ID → 화면의 파일 ID */
  files: Map<string, string>;
}

export interface TopicPlan {
  /** 입력의 폴더 ID → 폴더 key */
  folders: Map<string, string>;
  batches: TopicBatch[];
  /** 주제 폴더가 상한보다 많아 뒤쪽을 보내지 않았다 */
  truncated: boolean;
}

/** 묶음 하나의 JSON 상한(메시지 관문 상한보다 조금 작게) */
export const TOPIC_BATCH_MAX_CHARS = PAYLOAD_LIMITS.LLM_INPUT - 2000;
/** 그중 폴더 목록 몫(파일 20개가 들어갈 자리를 남긴다) */
export const TOPIC_FOLDERS_MAX_CHARS = 24_000;

export function planTopicBatches(folders: readonly TopicFolder[], files: readonly TopicFile[]): TopicPlan {
  const sent = folders.slice(0, TOPIC_MAX_FOLDERS);
  const ids = new Map<string, string>();
  sent.forEach((folder, index) => ids.set(`d${index + 1}`, folder.key));
  const folderList = (samples: number, pathMax: number) =>
    sent.map((folder, index) => ({
      id: `d${index + 1}`,
      path: folder.dirPath.join('/').slice(0, pathMax),
      samples: folder.samples.slice(0, samples).map((name) => name.slice(0, 120)),
    }));
  // 폴더 목록은 묶음마다 되풀이되므로 파일 자리를 남기도록 줄인다(표본 수 → 경로 길이 차례로)
  let folderInput = folderList(TOPIC_SAMPLES_PER_FOLDER, 200);
  for (const [samples, pathMax] of [
    [3, 200],
    [1, 200],
    [0, 200],
    [0, 80],
  ] as const) {
    if (JSON.stringify(folderInput).length <= TOPIC_FOLDERS_MAX_CHARS) break;
    folderInput = folderList(samples, pathMax);
  }
  const batches: TopicBatch[] = [];
  let current: TopicBatch | null = null;
  for (const file of files) {
    const entry = {
      title: file.title.slice(0, 300),
      ...(file.subtitle ? { subtitle: cut(file.subtitle, 300) } : {}),
      ...(file.journal ? { journal: cut(file.journal, 300) } : {}),
      ...(file.year ? { year: file.year.slice(0, 10) } : {}),
    };
    const fits = (batch: TopicBatch) => {
      if (batch.input.files.length >= TOPIC_BATCH_FILES) return false;
      const next = [...batch.input.files, { id: `f${batch.input.files.length + 1}`, ...entry }];
      return JSON.stringify({ ...batch.input, files: next }).length <= TOPIC_BATCH_MAX_CHARS;
    };
    if (!current || !fits(current)) {
      current = { input: { folders: folderInput, files: [] }, files: new Map() };
      batches.push(current);
    }
    const id = `f${current.input.files.length + 1}`;
    current.input.files.push({ id, ...entry });
    current.files.set(id, file.id);
  }
  return { folders: ids, batches, truncated: folders.length > sent.length };
}

/** 묶음을 반으로 나눈다(파일 ID는 그대로 둔다: 입력 스키마는 모양만 본다) */
export function splitBatch(batch: TopicBatch): [TopicBatch, TopicBatch] {
  const half = Math.ceil(batch.input.files.length / 2);
  const part = (files: ClassifyTopicInput['files']): TopicBatch => ({
    input: { folders: batch.input.folders, files },
    files: new Map(files.map((file) => [file.id, batch.files.get(file.id) as string])),
  });
  return [part(batch.input.files.slice(0, half)), part(batch.input.files.slice(half))];
}

export type TopicStop = 'locked' | 'needs-external' | 'quota' | 'aborted' | 'error';

const NEEDS_EXTERNAL = new Set(['not-configured', 'no-permission', 'unsupported-language', 'unsupported']);

function stopOf(reason: string): TopicStop {
  if (reason === 'locked' || reason === 'quota' || reason === 'aborted') return reason;
  if (NEEDS_EXTERNAL.has(reason)) return 'needs-external';
  return 'error';
}

export interface TopicResult {
  /** 화면의 파일 ID → 고른 폴더 key와 근거(none이면 null). 묻지 못한 파일은 없다 */
  picks: Map<string, { key: string; reason: string } | null>;
  stopped?: { reason: TopicStop; detail: string };
}

export async function classifyTopics(options: {
  folders: readonly TopicFolder[];
  files: readonly TopicFile[];
  runTask: (task: string, input: unknown, signal?: AbortSignal) => Promise<TaskResponse>;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<TopicResult & { truncated: boolean }> {
  const plan = planTopicBatches(options.folders, options.files);
  const byId = new Map(options.files.map((file) => [file.id, file]));
  const folderByKey = new Map(options.folders.map((folder) => [folder.key, folder]));
  const picks: TopicResult['picks'] = new Map();
  let done = 0;
  const queue = [...plan.batches];
  while (queue.length) {
    const batch = queue.shift() as TopicBatch;
    if (options.signal?.aborted)
      return { picks, stopped: { reason: 'aborted', detail: 'aborted' }, truncated: plan.truncated };
    const response = await options.runTask(CLASSIFY_TOPIC_NAME, batch.input, options.signal);
    // 모델 입력 한도를 넘으면(내장 모델은 작다) 반씩 나눠 다시 보낸다. 파일 하나로도 넘으면 폴더 목록이 너무 길다
    if (!response.ok && response.reason === 'too-long' && batch.input.files.length > 1) {
      queue.unshift(...splitBatch(batch));
      continue;
    }
    if (!response.ok)
      return {
        picks,
        stopped: { reason: stopOf(response.reason), detail: response.reason },
        truncated: plan.truncated,
      };
    const items = (response.value as { items?: TopicPick[] } | null)?.items ?? [];
    for (const [inputId, fileId] of batch.files) {
      const pick = items.find((item) => item.file === inputId);
      // none·모르는 ID는 목록에 없어 undefined
      const key = pick ? plan.folders.get(pick.folder) : undefined;
      const folder = key === undefined ? undefined : folderByKey.get(key);
      const file = byId.get(fileId) as TopicFile;
      // 연도·유형 폴더 조각이 이 파일과 확실히 어긋나면 버린다
      const fitsRules = folder
        ? compatible(
            folder.dirPath.map(segmentOf).filter((segment) => segment.kind !== 'other'),
            file,
          )
        : false;
      picks.set(fileId, folder && fitsRules ? { key: folder.key, reason: pick?.reason ?? '' } : null);
    }
    done += batch.files.size;
    options.onProgress?.(done, options.files.length);
  }
  return { picks, truncated: plan.truncated };
}

/** 규칙이 정한 자리는 늘 고른 폴더 아래의 폴더다(빈 key가 아니다) */
const under = (key: string, base: string) => key.startsWith(`${base}/`);

/**
 * 규칙 결정과 주제 제안을 합친다. 줄의 기본(미리 고른 옮길 곳)을 나쁘게 만들지 않는다:
 * - 규칙이 미리 고른 옮길 곳(move·create, preselect)이 있으면 규칙 그대로(주제 제안은 화면이 힌트로만 보인다).
 * - 규칙이 자리를 못 정했으면(none) 주제 제안.
 * - 미리 고르지 않은 규칙 자리(지금 폴더·여럿 중 하나·주제 폴더 파일의 제안)는 주제 폴더가 그 아래(더 구체적)일 때만 주제 제안.
 */
export function combineDecision(
  rule: RuleDecision | undefined,
  topic: { key: string; reason: string } | null | undefined,
  currentKey: string,
): FolderDecision | undefined {
  if (!topic) return rule;
  const move: TopicMove = { status: 'move', key: topic.key, by: ['topic'], preselect: false, reason: topic.reason };
  if (!rule || rule.status === 'none') return move;
  if ((rule.status === 'move' || rule.status === 'create') && rule.preselect) return rule;
  const targets =
    rule.status === 'move'
      ? [rule.key]
      : rule.status === 'create'
        ? [rule.parentKey ? `${rule.parentKey}/${rule.name}` : rule.name]
        : rule.status === 'stay'
          ? [currentKey]
          : rule.keys;
  return targets.some((target) => under(topic.key, target)) ? move : rule;
}

/** 주제 제안이 결정이 되었는가(아니면 화면은 힌트로만 보인다) */
export const isTopicMove = (decision: FolderDecision | undefined): decision is TopicMove =>
  decision?.status === 'move' && decision.by[0] === 'topic';
