// 내장 프리셋 (PLAN.md 9.3, 3.5). legacy 논문 6개와 보고서 4개를 새 템플릿 형식으로 옮겼다. ID는 builtin:<이름>.
// 논문 프리셋의 학위논문용 템플릿은 발행기관 자리를 "기관 학위"로 바꾼 것이다(legacy 엔진이 publisher 한 칸에 합쳐 냈다).
// 출력은 옮기기 전 엔진과 같다(tests/unit/format/presets.test.ts가 legacy 정의와 비교하고 스냅숏으로 고정한다).
// legacy 팝업·옵션은 3.10·3.11까지 legacy 형식의 프리셋을 쓴다. 두 정의가 어긋나지 않게 테스트가 같은 결과를 확인한다.
import { thesisPublisherGroup } from './legacy-template';
import type { FieldKey, FieldOptions, Template, Token } from './template';

const f = (field: FieldKey, options?: FieldOptions): Token =>
  options ? { kind: 'field', field, options } : { kind: 'field', field };
const t = (text: string): Token => ({ kind: 'text', text });
const group = (prefix: string, suffix: string, tokens: Token[]): Token => ({
  kind: 'group',
  ...(prefix ? { prefix } : {}),
  ...(suffix ? { suffix } : {}),
  tokens,
});

/** 학위논문용: 발행기관 필드를 "기관 학위" 그룹으로 바꾼다. 3.11: 편집기가 기본 배열에서 학위논문 배열을 다시 만들 때도 쓴다. */
export function thesisVariant(tokens: Token[]): Token[] {
  const publisher = thesisPublisherGroup({});
  return tokens.map((token) =>
    token.kind === 'field' && token.field === 'publisher'
      ? publisher
      : token.kind === 'group'
        ? { ...token, tokens: thesisVariant(token.tokens) }
        : token,
  );
}

function paper(name: string, label: string, tokens: Token[]): Template {
  return {
    id: `builtin:${name}`,
    name: label,
    locale: 'ko',
    byType: { default: tokens, thesis: thesisVariant(tokens) },
  };
}

function report(name: string, label: string, tokens: Token[]): Template {
  return { id: `builtin:report-${name}`, name: label, locale: 'ko', byType: { default: tokens } };
}

/** 논문 내장 프리셋 */
export const BUILTIN_PAPER_PRESETS: readonly Template[] = [
  paper('default', '기본 확장 양식', [
    f('authors'),
    t(', '),
    f('year'),
    t(', '),
    f('title'),
    t(', '),
    f('journal'),
    t(' '),
    f('volumeIssue'),
    t(', '),
    f('publisher'),
  ]),
  paper('academic', '표준 학술지 양식', [
    f('authors'),
    t(', '),
    f('title'),
    t(', '),
    f('journal'),
    t(' '),
    f('volumeIssue'),
    t(', '),
    f('publisher'),
    t(', '),
    f('year'),
  ]),
  paper('apa', 'APA 인용 양식', [
    f('authors'),
    t(' '),
    group('(', ')', [f('year')]),
    t(', '),
    f('title'),
    t(', '),
    f('journal'),
    t(', '),
    f('volumeIssue'),
  ]),
  paper('chicago', 'Chicago 인용 양식', [
    f('authors'),
    t(', '),
    f('year'),
    t(', '),
    f('title'),
    t(', '),
    f('journal'),
    t(', '),
    f('volumeIssue'),
    t(', '),
    f('publisher'),
  ]),
  paper('ieee', 'IEEE 인용 양식', [
    f('authors'),
    t(', '),
    f('title'),
    t(', '),
    f('journal'),
    t(', '),
    f('volumeIssue'),
    t(', '),
    f('year'),
  ]),
  paper('year-first', '연도 우선 정렬', [f('year'), t(', '), f('authors'), t(', '), f('title')]),
];

/** 보고서 내장 프리셋 */
export const BUILTIN_REPORT_PRESETS: readonly Template[] = [
  report('citation', '참고문헌식', [f('publisher'), t(', '), f('year'), t(', '), f('title')]),
  report('title', '제목 중심', [f('title')]),
  report('archive', '기관별 정리', [f('publisher'), t(' '), f('year'), t(' '), f('title')]),
  report('permit', '허가번호 포함', [
    f('permitNumber'),
    t(' '),
    f('publisher'),
    t(', '),
    f('year'),
    t(', '),
    f('title'),
  ]),
];

export const BUILTIN_PRESETS: readonly Template[] = [...BUILTIN_PAPER_PRESETS, ...BUILTIN_REPORT_PRESETS];

export function builtinPreset(id: string): Template | undefined {
  return BUILTIN_PRESETS.find((preset) => preset.id === id);
}

/** 기본으로 쓰는 프리셋 ID(legacy 기본 템플릿과 같은 것) */
export const DEFAULT_PRESET_IDS = { paper: 'builtin:default', report: 'builtin:report-citation' } as const;
