// 제공자마다 받는 JSON 스키마 모양으로 고친다(5.9). 작업 스키마는 z.toJSONSchema로 만든 것이다.
// - Anthropic(output_config.format): 객체마다 additionalProperties: false가 있어야 하고, 길이·범위 제약(minLength,
//   maxLength, minimum, maximum, multipleOf)과 큰 배열 제약은 받지 않는다(400). 제약은 래퍼의 zod가 다시 본다.
// - Google(responseJsonSchema)·OpenAI(엄격하지 않은 json_schema): $schema 같은 메타 칸만 뗀다.
// 지운 제약은 출력 검증(zod)에서 그대로 걸리므로 안전이 줄지 않는다.

type Schema = Record<string, unknown>;

const META = ['$schema', '$id'];
const ANTHROPIC_UNSUPPORTED = [
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'maxItems',
  'pattern',
];

function walk(node: unknown, visit: (schema: Schema) => Schema): unknown {
  if (Array.isArray(node)) return node.map((item) => walk(item, visit));
  if (!node || typeof node !== 'object') return node;
  const out: Schema = {};
  for (const [key, value] of Object.entries(node as Schema)) {
    // properties·$defs는 이름 → 스키마 표다(표 자체는 스키마가 아니라서 칸 이름을 지우지 않는다)
    if ((key === 'properties' || key === '$defs' || key === 'definitions') && value && typeof value === 'object') {
      out[key] = Object.fromEntries(Object.entries(value as Schema).map(([name, child]) => [name, walk(child, visit)]));
    } else out[key] = walk(value, visit);
  }
  return visit(out);
}

function withoutKeys(schema: Schema, keys: readonly string[]): Schema {
  const out = { ...schema };
  for (const key of keys) delete out[key];
  return out;
}

export function forAnthropic(schema: Schema): Schema {
  return walk(schema, (node) => {
    const next = withoutKeys(node, [...META, ...ANTHROPIC_UNSUPPORTED]);
    if (typeof next.minItems === 'number' && next.minItems > 1) delete next.minItems;
    if (next.type === 'object') next.additionalProperties = false;
    return next;
  }) as Schema;
}

export function forGoogle(schema: Schema): Schema {
  return walk(schema, (node) => withoutKeys(node, META)) as Schema;
}

export function forOpenAI(schema: Schema): Schema {
  return walk(schema, (node) => withoutKeys(node, META)) as Schema;
}
