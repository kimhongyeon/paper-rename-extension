// 5.4(PLAN.md 11.6의 1): AI 추정 서지는 빈 칸만 채우고, 고친 값이 그 위에 얹힌다. 출처는 'llm'(팝업의 "AI 추정").
import { describe, expect, it } from 'vitest';
import { applyLlmEstimates, parseLlmEstimates, putLlmEstimate, parseLlmEstimatesMap } from './llm-estimates';
import { applyUserEdits, fieldSources } from './user-edits';

const page = { titleMain: '', authors: ['김영희'], journalName: '한국고고학보', year: '', publisher: '' };

describe('applyLlmEstimates', () => {
  it('빈 칸만 채우고 값이 있는 칸은 덮지 않는다', () => {
    const { metadata, filled } = applyLlmEstimates(page, {
      titleMain: 'AI 제목',
      authors: ['다른 사람'],
      journalName: '다른 학술지',
      year: '2023',
    });
    expect(metadata).toEqual({
      titleMain: 'AI 제목',
      authors: ['김영희'],
      journalName: '한국고고학보',
      year: '2023',
      publisher: '',
    });
    expect(filled).toEqual(['titleMain', 'year']);
  });

  it('추정이 없거나 빈 값이면 그대로', () => {
    expect(applyLlmEstimates(page, null)).toEqual({ metadata: page, filled: [] });
    expect(applyLlmEstimates(page, { titleMain: '', authors: [] }).filled).toEqual([]);
  });

  it('얹는 순서: 페이지 → AI 추정(빈 칸) → 고친 값. 출처는 AI 추정 칸만 llm, 고친 칸은 user', () => {
    const { metadata, filled } = applyLlmEstimates(page, { titleMain: 'AI 제목', year: '2023' });
    const edits = { year: '2024' };
    expect(applyUserEdits(metadata, edits)).toMatchObject({ titleMain: 'AI 제목', year: '2024' });
    expect(fieldSources(metadata, edits, filled)).toEqual({
      titleMain: 'llm',
      authors: 'page',
      journalName: 'page',
      year: 'user',
    });
  });

  it('저장 모양은 고친 값과 같다(스키마·한도·오래된 것부터 지움)', () => {
    expect(parseLlmEstimates({ titleMain: '  제목 ', unknown: 1 })).toBeNull();
    expect(parseLlmEstimates({ titleMain: '  제목 ' })).toEqual({ titleMain: '제목' });
    const map = putLlmEstimate({}, 'url:https://a.example/1', { titleMain: '제목' }, 1);
    expect(map['url:https://a.example/1']).toEqual({ fields: { titleMain: '제목' }, at: 1 });
  });
});

it('비어 있는 필드에 추정값을 채우고 저장 후에도 공급자를 보존한다', () => {
  const key = 'url:https://a.example/1';
  const map = putLlmEstimate({}, key, { year: '2025' }, 1, 'builtin');
  expect(parseLlmEstimatesMap(map)[key]?.provider).toBe('builtin');
  expect(applyLlmEstimates({ year: null }, map[key]!.fields).filled).toEqual(['year']);
});
