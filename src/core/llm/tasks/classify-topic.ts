// LLM 작업 classify-topic(PLAN.md 12.4 4번, 6.7): 폴더 정리에서 서지를 얻은 파일을 사용자의 **기존 주제 폴더** 중 하나로 고른다.
// - 입력: 주제 폴더(짧은 ID·경로·PDF 이름 표본)와 파일(짧은 ID·서지 몇 칸). 폴더 이름·표본·서지는 untrusted로 감싼다.
// - 출력: 파일마다 폴더 ID 또는 none과 짧은 근거. 모델은 폴더를 만들 수 없다: 입력에 없는 폴더 ID는 none이다.
// - 모르는 파일 ID는 버리고, 빠지거나 겹친 파일은 none(처음 답), 입력에 없는 폴더 ID도 none. 모양이 틀린 답은 그 묶음만 실패.
// - 폴더 ID → 실제 폴더는 부르는 쪽이 자기 목록으로 바꾼다(모델이 쓴 글로 폴더를 찾지 않는다).
import { z } from 'zod';
import { untrusted } from '../prompt';
import { defineTask } from './task';

export const CLASSIFY_TOPIC_NAME = 'classify-topic';
export const TOPIC_NONE = 'none';
/** 한 번에 보내는 파일 수 */
export const TOPIC_BATCH_FILES = 20;
/** 보내는 주제 폴더 수 상한(넘으면 부르는 쪽이 알린다) */
export const TOPIC_MAX_FOLDERS = 60;
export const TOPIC_SAMPLES_PER_FOLDER = 5;
const PATH_MAX = 200;
const NAME_MAX = 120;
const FIELD_MAX = 300;
export const TOPIC_REASON_MAX = 120;

const folderId = z.string().regex(/^d\d{1,3}$/);
const fileId = z.string().regex(/^f\d{1,3}$/);

export const ClassifyTopicInput = z.object({
  folders: z
    .array(
      z.object({
        id: folderId,
        path: z.string().min(1).max(PATH_MAX),
        samples: z.array(z.string().max(NAME_MAX)).max(TOPIC_SAMPLES_PER_FOLDER),
      }),
    )
    .min(1)
    .max(TOPIC_MAX_FOLDERS),
  files: z
    .array(
      z.object({
        id: fileId,
        title: z.string().min(1).max(FIELD_MAX),
        subtitle: z.string().max(FIELD_MAX).optional(),
        journal: z.string().max(FIELD_MAX).optional(),
        year: z.string().max(10).optional(),
      }),
    )
    .min(1)
    .max(TOPIC_BATCH_FILES),
});
export type ClassifyTopicInput = z.infer<typeof ClassifyTopicInput>;

// 출력 스키마는 평범하게 둔다(catch·default·max를 넣으면 JSON 스키마에 default 등이 들어가 엄격한 구조화 출력이 거절할 수 있다).
// 모양이 틀린 답은 그 묶음만 invalid-output이고(그 파일들은 미분류), 있는 폴더 ID·입력 파일만 쓰는 것은 postProcess가 한다.
const Item = z.object({ file: z.string(), folder: z.string(), reason: z.string() });

export const ClassifyTopicOutput = z.object({ items: z.array(Item) });
export type ClassifyTopicOutput = z.infer<typeof ClassifyTopicOutput>;

export interface TopicPick {
  file: string;
  /** 입력의 폴더 ID 또는 none */
  folder: string;
  reason: string;
}

/** 근거 글: 제어 문자·줄 바꿈을 없애고 줄인다 */
function cleanReason(reason: string): string {
  return reason
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TOPIC_REASON_MAX);
}

/** 모델 답 → 입력 파일마다 하나(입력 차례). 입력에 없는 폴더는 none */
export function topicPicks(value: ClassifyTopicOutput, input: ClassifyTopicInput): { items: TopicPick[] } {
  const folders = new Set(input.folders.map((folder) => folder.id));
  const answers = new Map<string, TopicPick>();
  for (const item of value.items) {
    // 모르는 파일 ID의 답은 아래에서 입력 파일로만 꺼내므로 저절로 버려진다
    if (answers.has(item.file)) continue;
    const folder = folders.has(item.folder) ? item.folder : TOPIC_NONE;
    answers.set(item.file, { file: item.file, folder, reason: folder === TOPIC_NONE ? '' : cleanReason(item.reason) });
  }
  return {
    items: input.files.map((file) => answers.get(file.id) ?? { file: file.id, folder: TOPIC_NONE, reason: '' }),
  };
}

const SYSTEM = [
  "You sort academic documents into the user's existing topic folders.",
  'You get a list of folders (id, path, and a few PDF file names already in the folder) and a list of documents (id and bibliographic fields).',
  'For every document id, answer exactly one item: folder is the id of the one folder whose topic clearly matches the document, or "none" when no folder clearly fits or you are unsure.',
  'Never invent folder ids and never suggest new folders. Judge by topic (subject, region, period, method), not by year or document type.',
  'reason: a short phrase (under 100 characters) saying why the folder fits, written in the same language as the folder names. Leave it empty for "none".',
].join(' ');

function buildPrompt(input: ClassifyTopicInput): string {
  const folders = input.folders
    .map(
      (folder) =>
        `${folder.id}: ${folder.path}${folder.samples.length ? ` | files: ${folder.samples.join(' / ')}` : ''}`,
    )
    .join('\n');
  const files = input.files
    .map((file) =>
      [
        `${file.id}: ${file.title}`,
        file.subtitle ? `subtitle: ${file.subtitle}` : '',
        file.journal ? `journal: ${file.journal}` : '',
        file.year ? `year: ${file.year}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
    )
    .join('\n');
  return [
    'Folders:',
    untrusted(folders),
    'Documents:',
    untrusted(files),
    'Return only document IDs for file and folder IDs or "none" for folder. Use matching topic words in the title and folder as evidence.',
  ].join('\n');
}

export const classifyTopic = defineTask<ClassifyTopicInput, ClassifyTopicOutput>({
  name: CLASSIFY_TOPIC_NAME,
  input: ClassifyTopicInput,
  output: ClassifyTopicOutput,
  // Chrome이 f1.pdf나 실제 경로로 답하면 파일을 식별할 수 없다. 이 묶음의 ID만 생성하게 한다.
  builtinConstraint: ({ files, folders }) =>
    z.object({
      items: z.array(
        Item.extend({
          file: z.enum(files.map(({ id }) => id)),
          folder: z.enum([...folders.map(({ id }) => id), TOPIC_NONE]),
        }),
      ),
    }),
  system: SYSTEM,
  buildPrompt,
  postProcess: (value, input) => topicPicks(value, input),
});
