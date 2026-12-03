// 5.2b(PLAN.md 11.4.1): 한글 비율로 한국어 입력을 가린다.
import { describe, expect, it } from 'vitest';
import { isKoreanText } from '../../../src/core/llm/language';
import { untrusted } from '../../../src/core/llm/prompt';

describe('isKoreanText', () => {
  it.each([
    [
      '한국 학술지 서지',
      untrusted('한국고고학보 제128집\n백제 한성기 몽촌토성의 축조 목적과 기능\n김영희, 박철수'),
      true,
    ],
    [
      '영어 제목이 섞인 국내 논문',
      '고려시대 청자 가마터 연구 = A Study on Celadon Kilns of the Goryeo Dynasty, 정해인',
      true,
    ],
    [
      '영어 논문',
      untrusted('Journal of Archaeological Science\nEnergy = Mass: Revisiting Mortar Chemistry\nJohn Smith'),
      false,
    ],
    [
      '영어 글 속 한글 이름 하나',
      'Field report by the team of Dr. 김영희 on Roman concrete samples from the harbour',
      false,
    ],
    ['빈 글·기호만', ' 123 -- !!', false],
  ])('%s', (_name, text, expected) => {
    expect(isKoreanText(text)).toBe(expected);
  });
});
