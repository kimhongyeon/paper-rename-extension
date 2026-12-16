// 5.5(PLAN.md 11.6의 2): 어댑터 학습 작업. 모델은 개요의 번호만 고르고, 개요에 없는 번호는 버린다.
import { describe, expect, it } from 'vitest';
import { OUTLINE_MAX_CHARS } from '../../capture/learn-outline';
import { DOCUMENT_CLOSE, DOCUMENT_OPEN } from '../prompt';
import { LLM_TASKS } from '.';
import { LEARN_ADAPTER_MAX_CHARS, learnAdapter, picksOf } from './learn-adapter';

const OUTLINE = [
  '[0] a.logo "한빛학회"',
  '[1] h2.paper-heading "조선 후기 읍성"',
  '[2] span.writer-name "김민수"',
].join('\n');
const none = {
  title: -1,
  subtitle: -1,
  authors: [] as number[],
  containerTitle: -1,
  publisher: -1,
  year: -1,
  volume: -1,
  issue: -1,
  pages: -1,
  doi: -1,
};

describe('learn-adapter', () => {
  it('등록돼 있고, 프롬프트(시스템 포함)는 영어이며 개요는 구분자 안에 있다', () => {
    expect(LLM_TASKS).toContain(learnAdapter);
    expect(learnAdapter.system).not.toMatch(/[가-힣]/);
    const prompt = learnAdapter.buildPrompt({ outline: OUTLINE, url: 'https://journal.example.org/a' });
    expect(prompt.replace(OUTLINE, '')).not.toMatch(/[가-힣]/);
    expect(prompt).toContain(`${DOCUMENT_OPEN}\n${OUTLINE}\n${DOCUMENT_CLOSE}`);
    expect(LEARN_ADAPTER_MAX_CHARS).toBe(OUTLINE_MAX_CHARS);
  });

  it('개요 밖 번호는 버리고, 제목도 저자도 없으면 쓸 수 없는 출력이다', () => {
    const input = { outline: OUTLINE };
    expect(learnAdapter.postProcess?.({ ...none, title: 1, authors: [2, 7], year: 50 }, input)).toEqual({
      ...none,
      title: 1,
      authors: [2],
    });
    expect(learnAdapter.postProcess?.({ ...none, title: 9, year: 1 }, input)).toBeNull();
  });

  it('출력 → 칸마다 고른 번호(-1·중복 빼고, 어댑터 칸 이름으로)', () => {
    expect(picksOf({ ...none, title: 1, authors: [2, 2, 3], pages: 4, doi: 5 })).toEqual({
      title: [1],
      author: [2, 3],
      page: [4],
      DOI: [5],
    });
  });

  it('출력 스키마: 정수 번호만', () => {
    expect(learnAdapter.output.safeParse(none).success).toBe(true);
    expect(learnAdapter.output.safeParse({ ...none, title: 'h1.title' }).success).toBe(false);
    expect(learnAdapter.output.safeParse({ ...none, title: 1.5 }).success).toBe(false);
  });
});

it('주소가 없는 개요에는 페이지 주소 줄을 넣지 않는다', () => {
  expect(learnAdapter.buildPrompt({ outline: OUTLINE })).toMatch(/^Page outline:/);
});
