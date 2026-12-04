// LLM 작업: 자연어 프리셋(PLAN.md 11.6의 3, 5.6). 사용자가 적은 문장("저자, 연도, 제목 순으로, 제목은 낫표 없이")을
// 9.2의 Token[]로 바꾼다. 옵션의 양식 화면에서 사용자 실행으로만 부르고, 결과는 저장하지 않은 초안으로 열어 견본 미리보기를
// 본 뒤 사용자가 저장한다.
// 출력은 칸을 모두 적은 평평한 목록이다(작은 내장 모델이 중첩·선택 칸보다 잘 따른다). 그룹 대신 괄호는 wrap('parens' 등).
// wrap의 'default'는 "말하지 않음"이다: 옵션을 넣지 않아 엔진의 기본 괄호(제목 「」, 학술지 『』 …)가 그대로 쓰인다.
// 'none'을 기본처럼 고르면 모든 제목에서 괄호가 사라지기 때문이다.
import { z } from 'zod';
import { FIELD_KEYS, type FieldKey, type Token } from '../../format/template';
import { PRESET_NAME_MAX_CHARS, tokenSchema } from '../../format/template-schema';
import type { OutputLocaleId } from '../../locale/output';
import { untrusted } from '../prompt';
import { defineTask } from './task';

export const NL_PRESET_TEXT_MAX = 300;
const MAX_PARTS = 30;
const MAX_TOKENS = 40;
const TEXT_MAX = 20;
const LITERAL_MAX = 60;

/** 쪽마다 쓸 수 있는 필드(양식 화면의 쪽 판정과 맞춘다: 한쪽에만 있는 필드가 섞이면 양쪽 양식이 된다) */
export const NL_PRESET_FIELDS: Record<'paper' | 'report', readonly FieldKey[]> = {
  paper: [
    'authors',
    'year',
    'title',
    'journal',
    'volumeIssue',
    'publisher',
    'pages',
    'department',
    'genre',
    'doi',
    'originalFilename',
  ],
  report: [
    'title',
    'publisher',
    'year',
    'siteName',
    'permitNumber',
    'province',
    'district',
    'submittedDate',
    'sequenceNumber',
    'attachmentTitle',
    'originalFilename',
  ],
};

const WRAPS = [
  'default',
  'none',
  'single-corner',
  'double-corner',
  'angle',
  'double-angle',
  'quotes',
  'parens',
] as const;

export const NlPresetInput = z.object({
  text: z.string().trim().min(1).max(NL_PRESET_TEXT_MAX),
  side: z.enum(['paper', 'report']).default('paper'),
});
export type NlPresetInput = z.infer<typeof NlPresetInput>;

const Part = z.object({
  type: z.enum(['field', 'text', 'literal']),
  field: z.enum([...(FIELD_KEYS as readonly string[]), 'none'] as unknown as [string, ...string[]]),
  text: z.string().max(LITERAL_MAX),
  wrap: z.enum(WRAPS),
  maxAuthors: z.number().int().min(0).max(50),
});

export const NlPresetOutput = z.object({
  name: z.string().max(80),
  locale: z.enum(['default', 'ko', 'en']),
  parts: z.array(Part).max(MAX_PARTS),
});
export type NlPresetOutput = z.infer<typeof NlPresetOutput>;

const SYSTEM = [
  "You turn a user's description of a file-name or citation format into an ordered list of parts.",
  'Each part has every key: type, field, text, wrap, maxAuthors.',
  'type "field" inserts a bibliographic value: set field to its key and text to "". type "text" is a separator such as ", " or " " or "_" that is shown only between two printed values: set field to "none".',
  'type "literal" is fixed text that always appears (for example a prefix the user asks for): set field to "none".',
  "Field keys: authors (author names), year (publication year), title (title with subtitle), journal (journal name), volumeIssue (volume and issue), publisher, pages (page range), department (thesis department), genre (degree, e.g. master's thesis), doi, originalFilename (the original downloaded file name),",
  'siteName (excavation site name), permitNumber, province, district, submittedDate, sequenceNumber, attachmentTitle (for heritage reports).',
  'wrap puts brackets around a field: single-corner 「」, double-corner 『』, angle 〈〉, double-angle 《》, quotes "", parens (). Use "none" only when the user asks for no brackets; otherwise use "default", which keeps the usual brackets.',
  'maxAuthors: the number of authors to list before "et al." when the user asks; otherwise 0.',
  'locale: "en" only if the user asks for English-style output (et al.), "ko" if they ask for Korean style, otherwise "default". name: a short name for this format in the user\'s language.',
  'Example: "authors, year in parentheses, then title" -> authors; text ", "; year with wrap parens; text ", "; title with wrap default.',
  'Use only the fields the user mentions, in their order. Never add fields they did not ask for.',
].join(' ');

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export interface NlPreset {
  name: string;
  locale: OutputLocaleId | null;
  tokens: Token[];
}

/**
 * 모델 출력 → 토큰. 그쪽에 없는 필드·빈 글자·제어 문자는 버리고, 이어진 구분자는 마지막 것만(엔진도 그렇게 그린다),
 * 앞뒤의 구분자는 뺀다(늘 그려지지 않는다). 필드가 하나도 없으면 null. 토큰은 저장 스키마(tokenSchema)로 다시 본다.
 */
export function presetFromOutput(value: NlPresetOutput, side: 'paper' | 'report'): NlPreset | null {
  const allowed = new Set<string>(NL_PRESET_FIELDS[side]);
  const tokens: Token[] = [];
  for (const part of value.parts) {
    let token: Token | null = null;
    if (part.type === 'field' && allowed.has(part.field)) {
      const options: { wrap?: Exclude<(typeof WRAPS)[number], 'default'>; maxAuthors?: number } = {};
      if (part.wrap !== 'default') options.wrap = part.wrap;
      if (part.field === 'authors' && part.maxAuthors > 0) options.maxAuthors = part.maxAuthors;
      token = { kind: 'field', field: part.field as FieldKey, ...(Object.keys(options).length ? { options } : {}) };
    } else if (part.type === 'text' && part.text && part.text.length <= TEXT_MAX && !CONTROL.test(part.text)) {
      token = { kind: 'text', text: part.text };
    } else if (part.type === 'literal' && part.text.trim() && !CONTROL.test(part.text)) {
      token = { kind: 'literal', text: part.text.trim().slice(0, LITERAL_MAX) };
    }
    if (!token || !tokenSchema.safeParse(token).success) continue;
    const last = tokens[tokens.length - 1];
    if (token.kind === 'text' && last?.kind === 'text') tokens[tokens.length - 1] = token;
    else tokens.push(token);
  }
  while (tokens[0]?.kind === 'text') tokens.shift();
  while (tokens[tokens.length - 1]?.kind === 'text') tokens.pop();
  const kept = tokens.slice(0, MAX_TOKENS);
  if (!kept.some((token) => token.kind === 'field')) return null;
  const name = value.name.replace(CONTROL, '').trim().slice(0, PRESET_NAME_MAX_CHARS);
  return { name, locale: value.locale === 'default' ? null : value.locale, tokens: kept };
}

export const nlPreset = defineTask<NlPresetInput, NlPresetOutput>({
  name: 'nl-preset',
  input: NlPresetInput,
  output: NlPresetOutput,
  system: SYSTEM,
  buildPrompt: (input) =>
    [
      `Format for ${input.side === 'report' ? 'heritage reports' : 'papers'}.`,
      'User description:',
      untrusted(input.text),
    ].join('\n'),
  // 쓸 수 있는 토큰이 하나도 나오지 않으면 쓸 수 없는 출력이다(재시도 대상이 아니라 결과).
  postProcess: (value, input) => (presetFromOutput(value, input.side) ? value : null),
});
