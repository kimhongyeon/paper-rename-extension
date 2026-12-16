// LLM 작업: 사이트 어댑터 학습(PLAN.md 11.6의 2, 5.5). 입력은 콘텐츠 스크립트가 만든 축약 개요(core/capture/learn-outline),
// 출력은 칸마다 개요의 번호다. 모델은 선택자를 쓰지 않는다: 확장이 번호에서 다른 페이지에도 맞을 선택자·표 라벨을 만들고
// 이 페이지에 적용해 값이 나오는지 본 뒤 사용자에게 보인다. 자동 제안과 수동 생성 모두 저장은 사용자가 결정한다.
// 출력 모양은 칸을 하나씩 적은 평평한 객체다(작은 내장 모델이 레코드형보다 잘 따른다). 없는 칸은 -1.
import { z } from 'zod';
import { untrusted } from '../prompt';
import { defineTask } from './task';

/** 개요의 최대 글자 수(콘텐츠 스크립트의 OUTLINE_MAX_CHARS와 같은 값, 넘으면 자른다) */
export const LEARN_ADAPTER_MAX_CHARS = 5000;

export const LearnAdapterInput = z.object({
  outline: z.string().min(1).max(20_000),
  url: z.string().max(2000).optional(),
});
export type LearnAdapterInput = z.infer<typeof LearnAdapterInput>;

const index = z.number().int().min(-1).max(999);

export const LearnAdapterOutput = z.object({
  title: index,
  subtitle: index,
  authors: z.array(index).max(20),
  containerTitle: index,
  publisher: index,
  year: index,
  volume: index,
  issue: index,
  pages: index,
  doi: index,
});
export type LearnAdapterOutput = z.infer<typeof LearnAdapterOutput>;

const SYSTEM = [
  'You help a browser extension learn where a scholarly website shows the bibliographic record of a paper.',
  'Check whether the outline describes a single scholarly paper. For lists, news, or unrelated pages return -1 for every field and [] for authors. Each line is one element: [number] tag.class "visible text", and table values add (label: ...).',
  'For each field, answer the number of the element whose text is that field of the main paper on this page, or -1 if no element shows it.',
  'title: the paper title (not the site name, page heading, or menu). subtitle: its subtitle if shown separately. authors: the numbers of the elements that each hold one author name, in order (an empty list if none).',
  'containerTitle: the journal or series name. publisher: the publisher or issuing institution. year: the element showing the publication year or date.',
  'volume, issue, pages: the volume, issue, and page range. doi: the element showing the DOI.',
  'Pick elements of the main paper only; ignore related papers, references, and navigation. Never invent numbers that are not in the outline.',
].join(' ');

/** 출력 칸 → 어댑터 칸 이름(core/sites/user-adapter의 LEARNABLE_FIELDS) */
const FIELD_OF = {
  title: 'title',
  subtitle: 'subtitle',
  authors: 'author',
  containerTitle: 'containerTitle',
  publisher: 'publisher',
  year: 'year',
  volume: 'volume',
  issue: 'issue',
  pages: 'page',
  doi: 'DOI',
} as const;

export type LearnPicksOut = Partial<Record<(typeof FIELD_OF)[keyof typeof FIELD_OF], number[]>>;

/** 모델 출력 → 칸마다 고른 번호(콘텐츠 스크립트의 BUILD_LEARNED_ADAPTER에 넘긴다). -1·중복은 뺀다 */
export function picksOf(value: LearnAdapterOutput): LearnPicksOut {
  const picks: LearnPicksOut = {};
  for (const [key, field] of Object.entries(FIELD_OF) as Array<
    [keyof LearnAdapterOutput, (typeof FIELD_OF)[keyof typeof FIELD_OF]]
  >) {
    const raw = value[key];
    const list = [...new Set((Array.isArray(raw) ? raw : [raw]).filter((n) => n >= 0))];
    if (list.length) picks[field] = list;
  }
  return picks;
}

/** 개요의 줄 수(번호의 범위) */
const lineCount = (outline: string) => outline.slice(0, LEARN_ADAPTER_MAX_CHARS).split('\n').filter(Boolean).length;

export const learnAdapter = defineTask<LearnAdapterInput, LearnAdapterOutput>({
  name: 'learn-adapter',
  input: LearnAdapterInput,
  output: LearnAdapterOutput,
  system: SYSTEM,
  buildPrompt: (input) =>
    [
      input.url ? `Page URL: ${input.url}` : '',
      'Page outline:',
      untrusted(input.outline.slice(0, LEARN_ADAPTER_MAX_CHARS)),
    ]
      .filter(Boolean)
      .join('\n'),
  // 개요에 없는 번호는 버린다. 제목도 저자도 고르지 못했으면 쓸 수 없는 출력이다.
  postProcess: (value, input) => {
    const count = lineCount(input.outline);
    const inRange = (n: number) => (n >= 0 && n < count ? n : -1);
    const next: LearnAdapterOutput = {
      ...value,
      title: inRange(value.title),
      subtitle: inRange(value.subtitle),
      authors: value.authors.map(inRange).filter((n) => n >= 0),
      containerTitle: inRange(value.containerTitle),
      publisher: inRange(value.publisher),
      year: inRange(value.year),
      volume: inRange(value.volume),
      issue: inRange(value.issue),
      pages: inRange(value.pages),
      doi: inRange(value.doi),
    };
    return next.title >= 0 || next.authors.length ? next : null;
  },
});
