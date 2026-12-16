// 폴더 정리의 주제 폴더 분류(PLAN.md 12.4 4번, 6.7). 모델 부르기(runTask)는 넘겨받고, 나머지는 순수하다.
// 기존 주제 폴더 ID를 사용하고, 새 주제를 허용한 모드에서는 루트 아래의 안전한 이름 한 조각도 받는다.
// 기존 폴더의 연도·유형이 문서와 충돌하면 그 제안은 버린다.
// - 묶음(파일 20개, JSON 상한 안)마다 부르고, 처음 실패에서 멈춘다(남은 묶음을 보내지 않는다).
import {
  CLASSIFY_TOPIC_NAME,
  topicName,
  TOPIC_BATCH_FILES,
  TOPIC_MAX_FOLDERS,
  TOPIC_SAMPLES_PER_FOLDER,
  type ClassifyTopicInput,
  type TopicPick,
} from '../llm/tasks/classify-topic';
import { PAYLOAD_LIMITS } from '../messaging/guard';
import type { TaskResponse } from '../pdf/resolve-bib';
import { nameKey } from './rename-plan';
import {
  compatible,
  filingKind,
  segmentOf,
  type ClassifyItem,
  type FolderRef,
  type RuleDecision,
} from './classify-rules';

/** 주제 폴더로 옮기자는 결정(규칙 결정과 같은 move 모양 + 근거) */
export interface TopicMove {
  status: 'move';
  key: string;
  by: ['topic'];
  preselect: true;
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
    const category = filingKind(file);
    const entry: Omit<ClassifyTopicInput['files'][number], 'id'> = {
      ...(category === 'report' || category === 'excavation' ? { category } : {}),
      title: file.title.slice(0, 300),
      ...(file.subtitle ? { subtitle: file.subtitle.slice(0, 300) } : {}),
      ...(file.journal ? { journal: file.journal.slice(0, 300) } : {}),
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
    input: { ...batch.input, files },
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

export type TopicDestination = { key: string; reason: string; create?: boolean };
export interface TopicResult {
  /** 화면의 파일 ID → 고른 폴더 key와 근거(none이면 null). 묻지 못한 파일은 없다 */
  picks: Map<string, TopicDestination | null>;
  stopped?: { reason: TopicStop; detail: string };
}

// 새로 제안한 이름끼리 앞의 두 단어 이상이 같으면 가장 긴 공통 주제로 묶는다.
// 기존 파일·폴더와 충돌할 때는 원래 제안을 유지한다.
function groupNewTopics(
  picks: TopicResult['picks'],
  rootNames: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, TopicFile>,
) {
  const groups = new Map<string, TopicDestination[]>();
  for (const [id, pick] of picks) {
    if (!pick?.create) continue;
    const words = pick.key.split(/\s+/);
    if (words.length < 2) continue;
    const file = files.get(id)!;
    const prefix = JSON.stringify([
      file.kind === 'report' ? filingKind(file) : '',
      nameKey(words.slice(0, 2).join(' ')),
    ]);
    const group = groups.get(prefix) ?? [];
    group.push(pick);
    groups.set(prefix, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const common = group[0]!.key.split(/\s+/);
    for (const pick of group) {
      const words = pick.key.split(/\s+/);
      const mismatch = common.findIndex((word, i) => nameKey(word) !== nameKey(words[i] ?? ''));
      if (mismatch >= 0) common.length = mismatch;
    }
    const key = common.join(' ');
    if (rootNames.has(nameKey(key)) || segmentOf(key).kind !== 'other') continue;
    for (const pick of group) pick.key = key;
  }
}

export async function classifyTopics(options: {
  // 명시적으로 새 폴더를 허용한 경우에만 루트의 기존 항목 이름을 받는다.
  rootNames?: readonly string[];
  // 새로 분류할 때는 AI에 폴더를 보내지 않고 응답과 같은 이름의 실제 폴더만 로컬에서 확인한다.
  fresh?: boolean;
  folders: readonly TopicFolder[];
  files: readonly TopicFile[];
  runTask: (task: string, input: unknown, signal?: AbortSignal) => Promise<TaskResponse>;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}): Promise<TopicResult & { truncated: boolean }> {
  const candidates = options.fresh ? [] : options.folders;
  const plan = planTopicBatches(candidates, options.files);
  const rootNames = new Map(options.rootNames?.map((name) => [nameKey(name), name]));
  const proposed = new Map<string, string>();
  if (options.rootNames && !candidates.length) for (const batch of plan.batches) batch.input.allowNew = true;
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
    const unmatched: TopicFile[] = [];
    for (const [inputId, fileId] of batch.files) {
      const pick = items.find((item) => item.file === inputId);
      // none·모르는 ID는 목록에 없어 undefined
      const name = batch.input.allowNew && pick ? topicName(pick.folder) : null;
      if (name && segmentOf(name).kind === 'other') {
        const normalized = nameKey(name);
        const existing = rootNames.get(normalized);
        if (existing) {
          const known = options.folders.find((f) => f.key === existing);
          picks.set(fileId, known ? { key: existing, reason: pick!.reason } : null);
        } else {
          if (!proposed.has(normalized)) proposed.set(normalized, name);
          picks.set(fileId, { key: proposed.get(normalized)!, reason: pick!.reason, create: true });
        }
        continue;
      }
      if (batch.input.allowNew) {
        picks.set(fileId, null);
        continue;
      }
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
      if (options.rootNames && !fitsRules) {
        unmatched.push(file);
        continue;
      }
      picks.set(fileId, folder && fitsRules ? { key: folder.key, reason: pick?.reason ?? '' } : null);
    }
    // 기존 폴더 분류와 새 주제 작명을 분리해 기존 폴더 ID 제약을 유지한다.
    if (unmatched.length) {
      const followup = planTopicBatches([], unmatched).batches;
      for (const part of followup) part.input.allowNew = true;
      queue.unshift(...followup);
    }
    done += batch.files.size - unmatched.length;
    options.onProgress?.(done, options.files.length);
  }
  groupNewTopics(picks, rootNames, byId);
  // A shared topic (or a shortened common prefix) must not merge the two report categories.
  const categories = new Map<string, Set<string>>();
  for (const [id, pick] of picks) {
    if (!pick) continue;
    const kind = filingKind(byId.get(id)!);
    if (kind !== 'report' && kind !== 'excavation') continue;
    const key = nameKey(pick.key);
    const group = categories.get(key) ?? new Set<string>();
    group.add(kind);
    categories.set(key, group);
  }
  for (const [id, pick] of picks) {
    if (pick && categories.get(nameKey(pick.key))?.size === 2 && byId.get(id)!.kind === 'report') picks.set(id, null);
  }
  return { picks, truncated: plan.truncated };
}

/** 사용자가 주제 분류를 요청하면 미리보기에 반영한다. 제안이 없는 파일은 기존 규칙을 유지한다. */
export function combineDecision(
  rule: RuleDecision | undefined,
  topic: TopicDestination | null | undefined,
): FolderDecision | undefined {
  if (!topic) return rule;
  if (topic.create) return { status: 'create', parentKey: '', name: topic.key, preselect: true };
  return { status: 'move', key: topic.key, by: ['topic'], preselect: true, reason: topic.reason };
}
