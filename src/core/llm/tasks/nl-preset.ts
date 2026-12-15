// LLM 작업: 자연어 프리셋(PLAN.md 11.6의 3, 5.6). 사용자가 적은 문장("저자, 연도, 제목 순으로, 제목은 낫표 없이")을
// 9.2의 Token[]로 바꾼다. 옵션의 양식 화면에서 사용자 실행으로만 부르고, 결과는 저장하지 않은 초안으로 열어 견본 미리보기를
// 본 뒤 사용자가 저장한다.
// 출력은 필드 목록이다(필드마다 괄호·저자 수·뒤 구분자, 칸을 모두 적는다). 그룹 대신 괄호는 wrap('parens' 등).
// wrap의 'default'는 "말하지 않음"이다: 옵션을 넣지 않아 엔진의 기본 괄호(제목 「」, 학술지 『』 …)가 그대로 쓰인다.
// 'none'을 기본처럼 고르면 모든 제목에서 괄호가 사라지기 때문이다.
import { z } from 'zod';
import { FIELD_KEYS, type FieldKey, type Token } from '../../format/template';
import { PRESET_NAME_MAX_CHARS, tokenSchema } from '../../format/template-schema';
import type { OutputLocaleId } from '../../locale/output';
import { untrusted } from '../prompt';
import { scanSentence } from './nl-preset-scan';
import { defineTask } from './task';

export const NL_PRESET_TEXT_MAX = 300;
const MAX_FIELDS = 12;
const MAX_TOKENS = 40;
const TEXT_MAX = 20;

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

const Item = z.object({
  field: z.enum(FIELD_KEYS as unknown as [string, ...string[]]),
  wrap: z.enum(WRAPS),
  maxAuthors: z.number().int().min(0).max(20),
  /** 이 필드 다음에 올 구분자(마지막 필드는 비운다) */
  separator: z.string().max(TEXT_MAX),
});

export const NlPresetOutput = z.object({
  name: z.string().max(60),
  locale: z.enum(['default', 'ko', 'en']),
  fields: z.array(Item).max(MAX_FIELDS),
});
export type NlPresetOutput = z.infer<typeof NlPresetOutput>;

// 5.6 평가에서: "부분" 목록(필드·구분자·고정 글자를 따로)과 구체적인 예시를 주었더니 내장 모델이 예시(연도 괄호)를 베끼고,
// 일부 요청은 출력이 끝나지 않아 120초에 걸렸다. 필드 목록(필드마다 괄호·저자 수·뒤 구분자)으로 줄이고 예시를 뺐다.
const SYSTEM = [
  "You turn a user's description of a file-name or citation format into an ordered list of fields.",
  'List only the fields the user mentions, in the order they mention them. Never add a field they did not mention.',
  "Field keys: authors (author names), year (publication year), title (title with subtitle), journal (journal name), volumeIssue (volume and issue), publisher (publisher or issuing institution), pages (page range), department (thesis department), genre (degree, e.g. master's thesis), doi, originalFilename (the original downloaded file name),",
  'siteName (excavation site name), permitNumber, province, district, submittedDate, sequenceNumber, attachmentTitle (for heritage reports).',
  'For each field: wrap is the bracket the user asks for around that field (single-corner 「」, double-corner 『』, angle 〈〉, double-angle 《》, quotes "", parens ()), "none" if they ask for no brackets, and "default" if they say nothing about brackets for that field.',
  'maxAuthors is the number of authors to keep before "et al." if the user asks for a limit, otherwise 0.',
  'separator is the text between this field and the next one exactly as the user writes it (such as ", " or " " or "_" or " - "); use ", " if they give none; leave it empty for the last field.',
  'locale is "en" only if the user asks for English-style output, "ko" only if they ask for Korean style, otherwise "default". name is a short name for the format.',
].join(' ');

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_ALL = /[\u0000-\u001f\u007f-\u009f]/g;

export interface NlPreset {
  name: string;
  locale: OutputLocaleId | null;
  tokens: Token[];
}

/**
 * 모델 출력 → 토큰. 그쪽에 없는 필드·제어 문자·긴 구분자는 버린다. 필드가 하나도 없으면 null.
 * 토큰은 저장 스키마(tokenSchema)로 다시 본다. 고정 글자(literal)는 모델이 만들지 않는다(편집기의 칩으로 넣는다).
 */
export function presetFromOutput(value: NlPresetOutput, side: 'paper' | 'report'): NlPreset | null {
  const allowed = new Set<string>(NL_PRESET_FIELDS[side]);
  const tokens: Token[] = [];
  for (const item of value.fields) {
    if (!allowed.has(item.field)) continue;
    const options: { wrap?: Exclude<(typeof WRAPS)[number], 'default'>; maxAuthors?: number } = {};
    if (item.wrap !== 'default') options.wrap = item.wrap;
    if (item.field === 'authors' && item.maxAuthors > 0) options.maxAuthors = item.maxAuthors;
    const token: Token = {
      kind: 'field',
      field: item.field as FieldKey,
      ...(Object.keys(options).length ? { options } : {}),
    };
    if (!tokenSchema.safeParse(token).success) continue;
    tokens.push(token);
    const separator: Token = { kind: 'text', text: item.separator };
    if (item.separator && !CONTROL.test(item.separator) && tokenSchema.safeParse(separator).success)
      tokens.push(separator);
  }
  // 버린 필드 때문에 이어진 구분자는 마지막 것만(엔진도 그렇게 그린다), 앞뒤의 구분자는 뺀다(그려지지 않는다).
  const merged = tokens.filter((token, index) => !(token.kind === 'text' && tokens[index + 1]?.kind === 'text'));
  while (merged[0]?.kind === 'text') merged.shift();
  while (merged[merged.length - 1]?.kind === 'text') merged.pop();
  const kept = merged.slice(0, MAX_TOKENS);
  if (!kept.some((token) => token.kind === 'field')) return null;
  const name = value.name.replace(CONTROL_ALL, '').trim().slice(0, PRESET_NAME_MAX_CHARS);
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

/**
 * 문장에 대조한 양식(5.6). 문장에서 필드를 찾으면 문장이 정한다(필드·순서·괄호·구분자·저자 수·언어, nl-preset-scan).
 * 문장에서 필드를 하나도 못 찾을 때만 모델 출력을 쓴다(쪽 제한·저장 스키마는 presetFromOutput이 본다).
 * 이름은 늘 문장 앞부분이다(모델은 프롬프트의 말을 베껴 "papers" 같은 이름을 냈다).
 */
export function groundedPreset(text: string, side: 'paper' | 'report', value: NlPresetOutput | null): NlPreset | null {
  const name = text.replace(CONTROL_ALL, ' ').replace(/\s+/g, ' ').trim().slice(0, PRESET_NAME_MAX_CHARS);
  const scanned = scanSentence(text, side);
  if (scanned) {
    const tokens = scanned.tokens.filter((token) => tokenSchema.safeParse(token).success).slice(0, MAX_TOKENS);
    if (tokens.some((token) => token.kind === 'field')) return { name, locale: scanned.locale, tokens };
  }
  const fromModel = value ? presetFromOutput(value, side) : null;
  return fromModel ? { ...fromModel, name } : null;
}
