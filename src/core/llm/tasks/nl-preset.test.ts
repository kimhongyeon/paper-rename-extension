// 5.6(PLAN.md 11.6의 3): 자연어 프리셋 작업. 모델 출력 → 토큰 변환, 쪽 제한, 괄호 기본값, 프롬프트.
import { describe, expect, it } from 'vitest';
import { renderTemplate } from '../../format/template';
import { DOCUMENT_CLOSE, DOCUMENT_OPEN } from '../prompt';
import { LLM_TASKS } from '.';
import { nlPreset, presetFromOutput, type NlPresetOutput } from './nl-preset';
import type { BibItem } from '../../model/bib-item';

type Item = NlPresetOutput['fields'][number];
const field = (name: string, extra: Partial<Item> = {}): Item => ({
  field: name,
  wrap: 'default',
  maxAuthors: 0,
  separator: ', ',
  ...extra,
});
const out = (fields: Item[], extra: Partial<NlPresetOutput> = {}): NlPresetOutput => ({
  name: '내 양식',
  locale: 'default',
  fields,
  ...extra,
});

const ARTICLE: BibItem = {
  type: 'article-journal',
  title: '근대 문학의 매체성',
  author: [{ literal: '김영희' }, { literal: '박철수' }, { literal: '이민호' }],
  issued: { year: 2025 },
  containerTitle: '한국문학연구',
};

describe('presetFromOutput', () => {
  it('괄호를 말하지 않은 칸(default)은 옵션을 넣지 않아 기본 괄호(제목 「」)가 남고, 마지막 구분자는 빠진다', () => {
    const preset = presetFromOutput(out([field('authors'), field('year'), field('title')]), 'paper');
    expect(preset?.tokens).toEqual([
      { kind: 'field', field: 'authors' },
      { kind: 'text', text: ', ' },
      { kind: 'field', field: 'year' },
      { kind: 'text', text: ', ' },
      { kind: 'field', field: 'title' },
    ]);
    const rendered = renderTemplate({ id: 'x', name: 'x', locale: 'ko', byType: { default: preset!.tokens } }, ARTICLE);
    expect(rendered).toBe('김영희·박철수·이민호, 2025, 「근대 문학의 매체성」');
  });

  it('none·parens·저자 수는 옵션으로 넣는다', () => {
    const preset = presetFromOutput(
      out([
        field('authors', { maxAuthors: 1, separator: ' ' }),
        field('year', { wrap: 'parens', separator: ' ' }),
        field('title', { wrap: 'none', separator: '' }),
      ]),
      'paper',
    );
    expect(renderTemplate({ id: 'x', name: 'x', locale: 'ko', byType: { default: preset!.tokens } }, ARTICLE)).toBe(
      '김영희 외 2명 (2025) 근대 문학의 매체성',
    );
  });

  it('그쪽에 없는 필드는 그 뒤 구분자와 함께 버리고, 제어 문자·긴 구분자는 버린다', () => {
    const preset = presetFromOutput(
      out([
        field('authors', { separator: ' - ' }),
        field('siteName', { separator: ', ' }),
        field('year', { separator: '\u0007' }),
        field('title', { separator: 'x'.repeat(21) }),
      ]),
      'paper',
    );
    expect(preset?.tokens).toEqual([
      { kind: 'field', field: 'authors' },
      { kind: 'text', text: ' - ' },
      { kind: 'field', field: 'year' },
      { kind: 'field', field: 'title' },
    ]);
  });

  it('필드가 없으면 쓸 수 없다(null)', () => {
    expect(presetFromOutput(out([]), 'paper')).toBeNull();
    expect(presetFromOutput(out([field('journal')]), 'report')).toBeNull();
    expect(presetFromOutput(out([field('siteName')]), 'report')?.tokens).toEqual([
      { kind: 'field', field: 'siteName' },
    ]);
  });

  it('잘못된 토큰 옵션은 저장하지 않고 뒤의 유효한 필드는 보존한다', () => {
    const invalid = { ...field('authors'), maxAuthors: 999 };
    expect(presetFromOutput(out([invalid, field('title')]), 'paper')?.tokens).toEqual([
      { kind: 'field', field: 'title' },
    ]);
  });

  it('이름은 40자까지, 제어 문자 없이. 언어는 말했을 때만', () => {
    const preset = presetFromOutput(out([field('title')], { name: `${'가'.repeat(50)}\u0001`, locale: 'en' }), 'paper');
    expect(preset?.name).toBe('가'.repeat(40));
    expect(preset?.locale).toBe('en');
    expect(presetFromOutput(out([field('title')]), 'paper')?.locale).toBeNull();
    expect(presetFromOutput(out([field('title')], { name: '앞\u0001중간\u0007뒤' }), 'paper')?.name).toBe('앞중간뒤');
  });
});

describe('nl-preset 작업', () => {
  it('등록돼 있고, 프롬프트 틀은 영어이며 문장은 구분자 안에 있다', () => {
    expect(LLM_TASKS).toContain(nlPreset);
    expect(nlPreset.system).not.toMatch(/[가-힣]/);
    const prompt = nlPreset.buildPrompt({ text: '저자, 연도, 제목 순으로', side: 'paper' });
    expect(prompt).toContain(`${DOCUMENT_OPEN}\n저자, 연도, 제목 순으로\n${DOCUMENT_CLOSE}`);
    expect(prompt.replace('저자, 연도, 제목 순으로', '')).not.toMatch(/[가-힣]/);
    expect(nlPreset.buildPrompt({ text: 'title', side: 'report' })).toContain('Format for heritage reports.');
  });

  it('쓸 수 있는 토큰이 없으면 쓸 수 없는 출력이다', () => {
    expect(nlPreset.postProcess?.(out([field('siteName')]), { text: 'x', side: 'paper' })).toBeNull();
    expect(nlPreset.postProcess?.(out([field('title')]), { text: 'x', side: 'paper' })).not.toBeNull();
  });

  it('입력: 빈 문장·300자 넘는 문장은 받지 않는다', () => {
    expect(nlPreset.input.safeParse({ text: '  ' }).success).toBe(false);
    expect(nlPreset.input.safeParse({ text: 'x'.repeat(301) }).success).toBe(false);
    expect(nlPreset.input.safeParse({ text: '제목만' }).data).toEqual({ text: '제목만', side: 'paper' });
  });
});
