// B1(PLAN.md 8절): 내장 프리셋 6개의 파일명 스냅샷. APA가 닫는 괄호를 잃던 문제를 고정한다.
// 연속 구분자는 마지막 것만 남기되(빈 필드를 건너뛸 때), 괄호는 접지 않는다. 사이에 값이 없는 괄호 짝은 지운다.
import { describe, expect, it } from 'vitest';
import * as filename from '../../../tests/helpers/paper-filename-adapter';
import { PRESETS } from '../../../tests/fixtures/paper-migration-presets';

const meta = {
  authors: ['김영희', '박철수'],
  year: '2025',
  titleMain: '제목',
  journalName: '학보',
  volume: '3',
  issue: '1',
  publisher: '학회',
  pageFirst: '10',
  pageLast: '20',
};
const item = { filename: 'a.pdf', mime: 'application/pdf' };
const render = (name: keyof typeof PRESETS, data: Record<string, unknown>) =>
  filename.renderFilename(data, { ...PRESETS[name] }, item, {});

describe('built-in presets', () => {
  it.each([
    ['default', '김영희·박철수, 2025, 「제목」, 『학보』 3(1), 학회.pdf'],
    ['academic', '김영희·박철수, 「제목」, 『학보』 3(1), 학회, 2025.pdf'],
    ['apa', '김영희·박철수 (2025), 「제목」, 『학보』, 3(1).pdf'],
    ['chicago', '김영희·박철수, 2025, 「제목」, 『학보』, 3(1), 학회.pdf'],
    ['ieee', '김영희·박철수, 「제목」, 『학보』, 3(1), 2025.pdf'],
    ['year-first', '2025, 김영희·박철수, 「제목」.pdf'],
  ] as const)('%s', (name, expected) => {
    expect(render(name, meta)).toBe(expected);
  });

  it.each([
    ['default', '김영희·박철수, 「제목」, 『학보』 3(1), 학회.pdf'],
    ['academic', '김영희·박철수, 「제목」, 『학보』 3(1), 학회.pdf'],
    ['apa', '김영희·박철수, 「제목」, 『학보』, 3(1).pdf'],
    ['chicago', '김영희·박철수, 「제목」, 『학보』, 3(1), 학회.pdf'],
    ['ieee', '김영희·박철수, 「제목」, 『학보』, 3(1).pdf'],
    ['year-first', '김영희·박철수, 「제목」.pdf'],
  ] as const)('%s without a year', (name, expected) => {
    expect(render(name, { ...meta, year: '' })).toBe(expected);
  });
});

describe('bracket separators', () => {
  const t = (...values: string[]) => ({
    template: values.map((value) =>
      value.startsWith('$') ? { kind: 'field', value: value.slice(1) } : { kind: 'separator', value },
    ),
  });
  it('괄호가 맨 앞이나 맨 끝에 있어도 남긴다', () => {
    expect(filename.renderFilename(meta, t('openParen', '$year', 'closeParen', 'space', '$authors'), item, {})).toBe(
      '(2025) 김영희·박철수.pdf',
    );
    expect(filename.renderFilename(meta, t('$authors', 'space', 'openParen', '$year', 'closeParen'), item, {})).toBe(
      '김영희·박철수 (2025).pdf',
    );
  });
  it('값이 빈 괄호는 통째로 사라진다', () => {
    expect(
      filename.renderFilename(
        { ...meta, year: '' },
        t('$authors', 'space', 'openParen', '$year', 'closeParen'),
        item,
        {},
      ),
    ).toBe('김영희·박철수.pdf');
  });
});
