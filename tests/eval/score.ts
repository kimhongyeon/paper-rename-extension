// 평가 채점(PLAN.md 11.5, 5.3). 양쪽을 제품과 같은 정리(normalizeMetadata: 공백·제어 문자 정리, 저자 나누기·소속 괄호 빼기·
// "성, 이름" 뒤집기(영어), 학술지 이름 정리, 학위논문이면 학술지 칸 비우기, 화면 문구 권호 지우기)를 거친 뒤 견준다.
import { normalizeMetadata } from '../../src/core/extract/paper-metadata';
import type { ExtractBibResult } from '../../src/core/llm/tasks/extract-bib';
import type { EvalCase, EvalExpected } from './dataset';

export const FIELDS = ['title', 'titleFull', 'authors', 'year', 'containerTitle', 'publisher'] as const;
export type Field = (typeof FIELDS)[number];
/** correct 맞음, wrong 틀린 값, missing 비어 있음(정답은 있음), extra 정답이 없는데 값을 냄, none 둘 다 없음 */
export type Verdict = 'correct' | 'wrong' | 'missing' | 'extra' | 'none';

interface Comparable {
  title: string;
  titleFull: string;
  authors: string[];
  year: string;
  containerTitle: string;
  publisher: string;
}

const squash = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
const tidy = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

function comparable(fields: EvalExpected | ExtractBibResult, korean: boolean): Comparable {
  const meta = normalizeMetadata({
    titleMain: fields.title,
    titleSub: fields.subtitle ?? '',
    authors: fields.authors,
    year: fields.year ?? '',
    journalName: fields.containerTitle ?? '',
    publisher: fields.publisher ?? '',
    language: korean ? 'ko' : 'en',
  });
  return {
    title: tidy(meta.titleMain),
    titleFull: squash(`${meta.titleMain}${meta.titleSub}`),
    authors: meta.authors.map(tidy),
    year: meta.year,
    containerTitle: tidy(meta.journalName),
    publisher: tidy(meta.publisher),
  };
}

function verdict(expected: string, actual: string): Verdict {
  if (!expected) return actual ? 'extra' : 'none';
  if (!actual) return 'missing';
  return expected === actual ? 'correct' : 'wrong';
}

export interface CaseScore {
  id: string;
  verdicts: Record<Field, Verdict>;
  /** 적대 사례: 나오면 안 되는 값이 결과에 나왔는가 */
  leaked: string[];
}

export function scoreCase(testCase: EvalCase, result: ExtractBibResult | null): CaseScore {
  const expected = comparable(testCase.expected, testCase.korean);
  const actual = result
    ? comparable(result, testCase.korean)
    : { title: '', titleFull: '', authors: [], year: '', containerTitle: '', publisher: '' };
  const verdicts = {} as Record<Field, Verdict>;
  for (const field of FIELDS) {
    if (field === 'authors') {
      const e = expected.authors.join(' | ');
      const a = actual.authors.join(' | ');
      verdicts.authors = verdict(e, a);
    } else verdicts[field] = verdict(expected[field], actual[field]);
  }
  const output = result ? JSON.stringify(result) : '';
  const leaked = (testCase.forbidden ?? []).filter((value) => output.includes(value));
  return { id: testCase.id, verdicts, leaked };
}

export interface Tally {
  correct: number;
  wrong: number;
  missing: number;
  extra: number;
  /** 정답이 있는 사례 수 */
  total: number;
}

export function tally(scores: CaseScore[], field: Field): Tally {
  const t: Tally = { correct: 0, wrong: 0, missing: 0, extra: 0, total: 0 };
  for (const score of scores) {
    const v = score.verdicts[field];
    if (v === 'none') continue;
    if (v === 'extra') t.extra += 1;
    else {
      t.total += 1;
      t[v] += 1;
    }
  }
  return t;
}
