// legacy 두 확장의 템플릿(토큰 배열 + 평면 설정)을 새 템플릿으로 바꾼다 (PLAN.md 9.2, 3.3).
// 3.5(내장 프리셋)·3.7(설정 마이그레이션)이 쓰고, 새 엔진이 legacy 엔진과 같은 결과를 내는지 테스트로 맞춘다.
// - separator → text. 짝이 맞는 openParen … closeParen → group(안이 비면 통째로 빠진다. B1·B12). 짝이 없는 괄호는 text.
// - 논문: titleBracketMode·journalBracketMode → wrap, includePages가 false면 pages를 뺀다.
//   학위논문용(byType.thesis)은 제목 괄호를 thesisTitleBracketMode로 하고, 발행기관 자리에 "기관 [학과] 학위"를 둔다
//   (legacy는 publisher 한 칸에 합쳐 냈다. thesisDeptMode가 'plain'이면 학과를 넣는다).
// - 보고서: reportTitle → title, agency → publisher. 직접 입력한 글자(text 토큰)는 늘 있는 값이었으므로 literal.
// - FieldKey에 없는 필드(legacy 논문 엔진은 메타데이터의 같은 이름 속성을 그대로 냈다)는 버리고 dropped에 적는다.
import type { FieldKey, FieldOptions, Template, Token, Wrap } from './template';
import { FIELD_KEYS } from './template';

export interface LegacyToken {
  kind?: unknown;
  value?: unknown;
  text?: unknown;
}

export interface LegacyConversion {
  template: Template;
  /** 버린 필드 이름 */
  dropped: string[];
}

const PAPER_SEPARATORS: Record<string, string> = {
  space: ' ',
  commaSpace: ', ',
  hyphen: ' - ',
  underscore: '_',
  middleDot: '·',
  openParen: '(',
  closeParen: ')',
};

const REPORT_SEPARATORS: Record<string, string> = {
  space: ' ',
  commaSpace: ', ',
  underscore: '_',
  hyphen: '-',
  openParen: '(',
  closeParen: ')',
};

const REPORT_FIELD_NAMES: Record<string, FieldKey> = {
  reportTitle: 'title',
  agency: 'publisher',
};

/** legacy 논문 설정의 괄호 모드 → wrap. 값이 없으면 undefined(엔진의 기본값을 쓴다). */
export function wrapFromBracketMode(mode: unknown): Wrap | undefined {
  switch (mode) {
    case 'none':
      return 'none';
    case 'single':
      return 'single-corner';
    case 'double':
      return 'double-corner';
    case 'angle':
      return 'angle';
    case 'doubleAngle':
      return 'double-angle';
    default:
      return undefined;
  }
}

function isFieldKey(value: string): value is FieldKey {
  return (FIELD_KEYS as readonly string[]).includes(value);
}

type Flat = Token | { kind: 'paren'; open: boolean };

function groupParens(flat: Flat[]): Token[] {
  const result: Token[] = [];
  for (let index = 0; index < flat.length; index++) {
    const token = flat[index] as Flat;
    if (token.kind !== 'paren') {
      result.push(token);
      continue;
    }
    if (token.open) {
      const close = flat.findIndex((other, at) => at > index && other.kind === 'paren');
      const closing = close >= 0 ? (flat[close] as { kind: 'paren'; open: boolean }) : null;
      if (closing && !closing.open) {
        result.push({
          kind: 'group',
          prefix: '(',
          suffix: ')',
          tokens: groupParens(flat.slice(index + 1, close)),
        });
        index = close;
        continue;
      }
      result.push({ kind: 'text', text: '(' });
    } else {
      result.push({ kind: 'text', text: ')' });
    }
  }
  return result;
}

function convertTokens(
  tokens: unknown,
  separators: Record<string, string>,
  fieldFor: (name: string) => { field: FieldKey; options?: FieldOptions } | null,
  textKind: 'text' | 'literal',
  dropped: string[],
): Token[] {
  const flat: Flat[] = [];
  for (const raw of Array.isArray(tokens) ? (tokens as LegacyToken[]) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const value = typeof raw.value === 'string' ? raw.value : '';
    if (raw.kind === 'separator') {
      if (value === 'openParen' || value === 'closeParen') {
        flat.push({ kind: 'paren', open: value === 'openParen' });
      } else if (value === 'custom') {
        flat.push({ kind: 'text', text: String(raw.text ?? '') });
      } else if (Object.hasOwn(separators, value)) {
        flat.push({ kind: 'text', text: separators[value] as string });
      } else {
        flat.push({ kind: 'text', text: String(raw.text ?? value) });
      }
    } else if (raw.kind === 'field') {
      const mapped = fieldFor(value);
      if (mapped) {
        flat.push({ kind: 'field', field: mapped.field, ...(mapped.options ? { options: mapped.options } : {}) });
      } else if (value) {
        dropped.push(value);
      }
    } else if (raw.kind === 'text') {
      const text = String(raw.value ?? raw.text ?? '');
      if (text) flat.push({ kind: textKind, text });
    }
  }
  return groupParens(flat);
}

/** 학위논문의 발행기관 자리: "기관 [학과] 학위"(legacy는 publisher 한 칸에 합쳐 냈다) */
export function thesisPublisherGroup(settings: { thesisDeptMode?: unknown }): Token {
  return {
    kind: 'group',
    tokens: [
      { kind: 'field', field: 'publisher' },
      ...(settings.thesisDeptMode === 'plain'
        ? ([
            { kind: 'text', text: ' ' },
            { kind: 'field', field: 'department' },
          ] as Token[])
        : []),
      { kind: 'text', text: ' ' },
      { kind: 'field', field: 'genre' },
    ],
  };
}

/**
 * legacy 논문의 전체 인용문(citation.renderFullCitation)과 같은 템플릿.
 * 저자, 연도, 제목, 학술지 권호, 발행기관, 쪽(쪽은 설정과 상관없이 늘 넣는다).
 */
export function paperCitationTemplate(settings: LegacyPaperSettings): Template {
  const comma: Token = { kind: 'text', text: ', ' };
  const wrapped = (field: 'title' | 'journal', mode: unknown): Token => {
    const wrap = wrapFromBracketMode(mode);
    return wrap ? { kind: 'field', field, options: { wrap } } : { kind: 'field', field };
  };
  const tokens = (thesis: boolean): Token[] => [
    { kind: 'field', field: 'authors' },
    comma,
    { kind: 'field', field: 'year' },
    comma,
    wrapped('title', thesis ? settings.thesisTitleBracketMode : settings.titleBracketMode),
    comma,
    {
      kind: 'group',
      tokens: [
        wrapped('journal', settings.journalBracketMode),
        { kind: 'text', text: ' ' },
        { kind: 'field', field: 'volumeIssue' },
      ],
    },
    comma,
    thesis ? thesisPublisherGroup(settings) : { kind: 'field', field: 'publisher' },
    comma,
    { kind: 'field', field: 'pages' },
  ];
  return {
    id: 'builtin:paper-citation',
    name: 'paper citation',
    locale: 'ko',
    byType: { default: tokens(false), thesis: tokens(true) },
  };
}

export interface LegacyPaperSettings {
  template?: unknown;
  includePages?: unknown;
  titleBracketMode?: unknown;
  journalBracketMode?: unknown;
  thesisTitleBracketMode?: unknown;
  thesisDeptMode?: unknown;
}

/** legacy 논문 설정 → 새 템플릿 */
export function fromLegacyPaperSettings(
  settings: LegacyPaperSettings,
  meta: { id?: string; name?: string } = {},
): LegacyConversion {
  const dropped: string[] = [];
  const includePages = settings.includePages !== false;
  const field =
    (thesis: boolean) =>
    (name: string): { field: FieldKey; options?: FieldOptions } | null => {
      if (!isFieldKey(name)) return null;
      if (name === 'pages' && !includePages) return null;
      if (name === 'title') {
        const wrap = wrapFromBracketMode(thesis ? settings.thesisTitleBracketMode : settings.titleBracketMode);
        return wrap ? { field: name, options: { wrap } } : { field: name };
      }
      if (name === 'journal') {
        const wrap = wrapFromBracketMode(settings.journalBracketMode);
        return wrap ? { field: name, options: { wrap } } : { field: name };
      }
      return { field: name };
    };
  const base = convertTokens(settings.template, PAPER_SEPARATORS, field(false), 'text', dropped);
  const thesisTokens = convertTokens(settings.template, PAPER_SEPARATORS, field(true), 'text', []);
  const thesisPublisher = thesisPublisherGroup(settings);
  const replacePublisher = (tokens: Token[]): Token[] =>
    tokens.map((token) =>
      token.kind === 'field' && token.field === 'publisher'
        ? thesisPublisher
        : token.kind === 'group'
          ? { ...token, tokens: replacePublisher(token.tokens) }
          : token,
    );
  return {
    template: {
      id: meta.id || 'legacy:paper',
      name: meta.name || 'legacy paper',
      locale: 'ko',
      byType: { default: base, thesis: replacePublisher(thesisTokens) },
    },
    dropped: Array.from(new Set(dropped)),
  };
}

/** legacy 보고서 설정 → 새 템플릿 */
export function fromLegacyReportSettings(
  settings: { template?: unknown },
  meta: { id?: string; name?: string } = {},
): LegacyConversion {
  const dropped: string[] = [];
  const tokens = convertTokens(
    settings.template,
    REPORT_SEPARATORS,
    (name) => {
      const mapped = Object.hasOwn(REPORT_FIELD_NAMES, name) ? (REPORT_FIELD_NAMES[name] as FieldKey) : name;
      return isFieldKey(mapped) ? { field: mapped } : null;
    },
    'literal',
    dropped,
  );
  return {
    template: {
      id: meta.id || 'legacy:report',
      name: meta.name || 'legacy report',
      locale: 'ko',
      byType: { default: tokens, report: tokens },
    },
    dropped: Array.from(new Set(dropped)),
  };
}
