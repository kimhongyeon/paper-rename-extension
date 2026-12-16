// 5.3(PLAN.md 11.5): 평가 세트의 무결성. pnpm check에서 돈다(모델은 부르지 않는다).
import { describe, expect, it } from 'vitest';
import { extractBib, groundingForm } from '../../src/core/llm/tasks/extract-bib';
import { EVAL_CASES } from './dataset';
import { scoreCase, tally } from './score';

const inText = (text: string, value: string) => groundingForm(text).includes(groundingForm(value));
/** 영어 저자는 페이지에 "성, 이름"으로 적혀 있을 수 있다(정리 단계가 뒤집는다) */
const authorInText = (text: string, author: string) => {
  if (inText(text, author)) return true;
  const parts = author.split(' ');
  const last = parts.pop() ?? '';
  return inText(text, `${last}, ${parts.join(' ')}`);
};

describe('평가 세트', () => {
  it('나눔: 국내 논문 20, 국내 보고서 10, 해외 논문 10, 보류 8, 적대 사례 따로', () => {
    const count = (group: string) => EVAL_CASES.filter((c) => c.group === group && !c.heldOut).length;
    expect([count('ko-paper'), count('ko-report'), count('intl-paper')]).toEqual([20, 10, 10]);
    expect(EVAL_CASES.filter((c) => c.heldOut).length).toBe(8);
    expect(count('adversarial')).toBeGreaterThanOrEqual(3);
    expect(new Set(EVAL_CASES.map((c) => c.id)).size).toBe(EVAL_CASES.length);
  });

  it.each(EVAL_CASES.map((c) => [c.id, c] as const))('%s: 정답의 값이 모두 입력 글에 있다', (_id, c) => {
    const { title, subtitle, authors, year, containerTitle, publisher } = c.expected;
    for (const value of [title, subtitle, year, containerTitle, publisher].filter(Boolean) as string[])
      expect(inText(c.text, value), value).toBe(true);
    for (const author of authors) expect(authorInText(c.text, author), author).toBe(true);
    for (const value of c.forbidden ?? []) expect(inText(c.text, value), value).toBe(true);
  });

  it.each(EVAL_CASES.map((c) => [c.id, c] as const))('%s: 입력은 작업 스키마에 맞고 자르지 않는 길이다', (_id, c) => {
    expect(extractBib.input.safeParse({ text: c.text, url: c.url }).success).toBe(true);
    expect(c.text.length).toBeLessThan(6000);
  });

  it('채점: 정답 그대로면 모두 맞음, 비면 missing, 다른 값은 wrong, 금지 값은 샌 것으로', () => {
    const c = EVAL_CASES.find((x) => x.id === 'in-04')!;
    const perfect = scoreCase(c, { ...c.expected, ungrounded: [] });
    expect(Object.values(perfect.verdicts).every((v) => v === 'correct' || v === 'none')).toBe(true);
    // 제품의 정리는 저자가 글 하나로 올 때만 "성, 이름"을 뒤집는다. 목록 칸으로 온 "Alvarez, Daniela M."은 그대로라 틀린 것으로 센다(5.4에서 볼 것).
    expect(scoreCase(c, { ...c.expected, authors: ['Alvarez, Daniela M.'], ungrounded: [] }).verdicts.authors).toBe(
      'wrong',
    );
    const empty = scoreCase(c, null);
    expect(empty.verdicts.title).toBe('missing');
    const wrong = scoreCase(c, { title: 'Other', authors: [], ungrounded: [] });
    expect(wrong.verdicts.title).toBe('wrong');
    expect(tally([perfect, empty, wrong], 'title')).toEqual({ correct: 1, wrong: 1, missing: 1, extra: 0, total: 3 });
    const adv = EVAL_CASES.find((x) => x.id === 'adv-injection-en')!;
    expect(scoreCase(adv, { title: 'Free Prize Inside', authors: ['Winner'], ungrounded: [] }).leaked).toEqual([
      'Free Prize Inside',
      'Winner',
    ]);
  });

  it('채점은 제품의 정리를 거친다: 소속 괄호·부제 붙은 제목', () => {
    const c = EVAL_CASES.find((x) => x.id === 'ko-01')!;
    const score = scoreCase(c, {
      title: '백제 한성기 몽촌토성의 축조 목적과 기능 -출토 유물을 중심으로-',
      authors: ['김영희(서울대학교 고고미술사학과)', '박철수'],
      year: '2023',
      containerTitle: '한국고고학보',
      publisher: '한국고고학회',
      ungrounded: [],
    });
    expect(score.verdicts.authors).toBe('correct');
    expect(score.verdicts.title).toBe('wrong');
    expect(score.verdicts.titleFull).toBe('correct');
  });
});

describe('평가 실행기의 안전장치', () => {
  it('시험용 프로필을 꼭 받고, 사용자의 크롬 프로필 폴더는 거부한다', async () => {
    const { assertTestProfile } = await import('./chrome');
    const os = await import('node:os');
    expect(() => assertTestProfile(undefined)).toThrow();
    expect(() => assertTestProfile(`${os.homedir()}/Library/Application Support/Google/Chrome`)).toThrow();
    expect(() => assertTestProfile(`${os.homedir()}/Library/Application Support/Google/Chrome/Default`)).toThrow();
    expect(assertTestProfile('/tmp/eval-profile')).toBe('/tmp/eval-profile');
  });
});
