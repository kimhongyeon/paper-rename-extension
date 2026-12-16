// 템플릿(프리셋)의 zod 스키마 (PLAN.md 9.3, 3.6). 사용자 프리셋을 저장소에서 읽을 때와 JSON 파일에서 가져올 때 쓴다.
// zod는 백그라운드·화면 쪽에서만 쓴다(콘텐츠 스크립트에는 넣지 않는다, S9).
import { z } from 'zod';
import { ITEM_TYPES } from '../model/bib-item';
import { FIELD_KEYS, type Template, type Token } from './template';

/** 사용자 프리셋 이름 길이 상한(2.13과 같다) */
export const PRESET_NAME_MAX_CHARS = 40;
const MAX_TOKENS = 40;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

const noControl = (value: string) => !CONTROL_CHARS.test(value);

export const fieldOptionsSchema = z
  .object({
    maxAuthors: z.number().int().min(1).max(50).optional(),
    authorForm: z.enum(['full', 'family']).optional(),
    joiner: z.string().max(10).refine(noControl).optional(),
    wrap: z.enum(['none', 'single-corner', 'double-corner', 'angle', 'double-angle', 'quotes', 'parens']).optional(),
    yearForm: z.literal('yyyy').optional(),
    truncate: z.number().int().min(1).max(500).optional(),
  })
  .strict();

export const tokenSchema: z.ZodType<Token> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('field'),
        field: z.enum(FIELD_KEYS as unknown as [string, ...string[]]),
        options: fieldOptionsSchema.optional(),
      })
      .strict(),
    z.object({ kind: z.literal('text'), text: z.string().max(20).refine(noControl) }).strict(),
    z.object({ kind: z.literal('literal'), text: z.string().min(1).max(60).refine(noControl) }).strict(),
    z
      .object({
        kind: z.literal('group'),
        prefix: z.string().max(10).refine(noControl).optional(),
        suffix: z.string().max(10).refine(noControl).optional(),
        tokens: z.array(tokenSchema).max(MAX_TOKENS),
      })
      .strict(),
  ]),
) as z.ZodType<Token>;

const tokensSchema = z.array(tokenSchema).min(1).max(MAX_TOKENS);

const typedTokensSchema = z
  .object(
    Object.fromEntries([
      ['default', tokensSchema],
      ...ITEM_TYPES.map((type) => [type, tokensSchema.optional()]),
    ]) as Record<string, typeof tokensSchema>,
  )
  .strict();

export const templateSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z
      .string()
      .transform((value) => value.trim())
      .pipe(z.string().min(1).max(PRESET_NAME_MAX_CHARS).refine(noControl)),
    locale: z.enum(['ko', 'en']),
    byType: typedTokensSchema,
    citation: typedTokensSchema.optional(),
  })
  .strict();

/** 값을 템플릿으로 검사한다. 맞지 않으면 null. */
export function parseTemplate(value: unknown): Template | null {
  const result = templateSchema.safeParse(value);
  return result.success ? (result.data as unknown as Template) : null;
}

/** 내보내기 파일 형식 */
export const PRESET_FILE_FORMAT = 'paper-rename-presets';
export const PRESET_FILE_VERSION = 1;

export const presetFileSchema = z
  .object({
    format: z.literal(PRESET_FILE_FORMAT),
    version: z.literal(PRESET_FILE_VERSION),
    presets: z.array(z.unknown()).max(200),
  })
  .strict();
