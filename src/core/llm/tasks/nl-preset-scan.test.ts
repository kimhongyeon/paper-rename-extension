// 5.6: 자연어 프리셋의 문장 읽기. 문장에서 알 수 있는 것(필드·순서·괄호·구분자·저자 수·언어)은 문장이 정하고,
// 필드를 못 찾을 때만 모델 출력을 쓴다.
import { describe, expect, it } from 'vitest';
import type { Token } from '../../format/template';
import { scanSentence, wrapsOf } from './nl-preset-scan';
import { groundedPreset, type NlPresetOutput } from './nl-preset';

const shape = (tokens: Token[] | undefined) =>
  (tokens ?? []).map((token) =>
    token.kind === 'field'
      ? [token.field, token.options?.wrap, token.options?.maxAuthors && `max=${token.options.maxAuthors}`]
          .filter(Boolean)
          .join(':')
      : token.kind === 'text'
        ? `"${token.text}"`
        : token.kind === 'literal'
          ? `literal:${token.text}`
          : 'group',
  );
const scan = (text: string, side: 'paper' | 'report' = 'paper') => shape(scanSentence(text, side)?.tokens);

describe('괄호 표현과 필드명 구분', () => {
  it('필드 이름 안에 들어간 괄호는 무시하고 독립된 괄호 표현만 적용한다', () => {
    const wraps = wrapsOf('문서(제목) 연도 괄호', [
      { field: 'title', start: 0, end: 6 },
      { field: 'year', start: 7, end: 9 },
    ]);
    expect([...wraps]).toEqual([['year', 'parens']]);
  });
});

describe('scanSentence', () => {
  it('말한 순서대로, 말한 필드만', () => {
    expect(scan('제목을 맨 앞에, 그 뒤에 저자와 연도')).toEqual(['title', '", "', 'authors', '", "', 'year']);
    expect(scan('저자, 제목, 학술지, 쪽수')).toEqual(['authors', '", "', 'title', '", "', 'journal', '", "', 'pages']);
  });

  it('긴 말이 먼저: 출판연도는 연도(출판사가 아니다), 발행기관은 발행처', () => {
    expect(scan('출판사와 출판연도만')).toEqual(['publisher', '", "', 'year']);
    expect(scan('발행기관, 연도')).toEqual(['publisher', '", "', 'year']);
  });

  it('괄호 말이 없으면 기본 괄호(옵션 없음), 있으면 가장 가까운 필드에, "안에"는 뒤 필드에', () => {
    expect(scan('저자 연도 제목')).toEqual(['authors', '", "', 'year', '", "', 'title']);
    expect(scan('저자 다음에 괄호 안에 연도, 그다음 제목')).toEqual([
      'authors',
      '", "',
      'year:parens',
      '", "',
      'title',
    ]);
    expect(scan('저자 연도 제목인데 제목은 겹낫표로 감싸기')).toEqual([
      'authors',
      '", "',
      'year',
      '", "',
      'title:double-corner',
    ]);
    expect(scan('APA-like: authors, (year), title')).toEqual(['authors', '", "', 'year:parens', '", "', 'title']);
    expect(scan('Author, year in parentheses, title')).toEqual(['authors', '", "', 'year:parens', '", "', 'title']);
    expect(scan('title in quotes, year')).toEqual(['title:quotes', '", "', 'year']);
    expect(scan('title in quotes, then year')).toEqual(['title:quotes', '", "', 'year']);
    // "안에"가 붙으면 더 가까운 앞 필드가 아니라 뒤 필드
    expect(scan('저자 괄호 안에 연도')).toEqual(['authors', '", "', 'year:parens']);
    // 같은 필드를 다시 부른 뒤의 괄호 말("연도는 괄호")은 그 필드에
    expect(scan('저자 연도 제목, 연도는 괄호')).toEqual(['authors', '", "', 'year:parens', '", "', 'title']);
    expect(scan('겹낫표 안에 제목, 연도는 괄호')).toEqual(['title:double-corner', '", "', 'year:parens']);
  });

  it('"없이·빼고·without"은 괄호 없음', () => {
    expect(scan('연도_제목 형식으로, 제목에 낫표는 빼고')).toEqual(['year', '"_"', 'title:none']);
    expect(scan('title without quotes, then year')).toEqual(['title:none', '", "', 'year']);
  });

  it('구분자는 두 필드 사이가 문장부호뿐일 때만 그것, 아니면 ", "', () => {
    expect(scan('author - year - title')).toEqual(['authors', '" - "', 'year', '" - "', 'title']);
    expect(scan('저자,연도')).toEqual(['authors', '", "', 'year']);
    expect(scan('저자 그리고 연도')).toEqual(['authors', '", "', 'year']);
  });

  it('저자 수와 영어 양식', () => {
    expect(scan('저자는 두 명까지만, 그 뒤에 연도와 제목')).toEqual(['authors:max=2', '", "', 'year', '", "', 'title']);
    expect(scan('first author only, pub year, paper title, venue')).toEqual([
      'authors:max=1',
      '", "',
      'year',
      '", "',
      'title',
      '", "',
      'journal',
    ]);
    expect(scanSentence('English style with et al. after the first author, then year', 'paper')?.locale).toBe('en');
    expect(scanSentence('저자, 연도', 'paper')?.locale).toBeNull();
    expect(scan('대표 저자만, 연도')).toEqual(['authors:max=1', '", "', 'year']);
    expect(scan('up to three authors, year')).toEqual(['authors:max=3', '", "', 'year']);
    expect(scan('저자는 0명만, 제목')).toEqual(['authors', '", "', 'title']);
    expect(scan('up to 0 authors, title')).toEqual(['authors', '", "', 'title']);
    expect(scanSentence('한국어 양식으로 저자와 제목', 'paper')?.locale).toBe('ko');
  });

  it('쪽마다의 필드: 보고서의 유적 이름, 논문 쪽에서는 유적을 모른다', () => {
    expect(scan('조사 대상지 다음에 제목', 'report')).toEqual(['siteName', '", "', 'title']);
    expect(scan('유적 이름 다음에 제목, 끝에 연도', 'report')).toEqual(['siteName', '", "', 'title', '", "', 'year']);
    expect(scan('유적 이름과 학술지', 'paper')).toEqual(['journal']);
    expect(scanSentence('아무 말이나', 'paper')).toBeNull();
  });

  it('보고서에서 언급한 필드와 구분자만 읽고 논문 전용 저자는 추가하지 않는다', () => {
    expect(scan('유적명 / 허가번호 / 보고서 제목', 'report')).toEqual([
      'siteName',
      '" / "',
      'permitNumber',
      '" / "',
      'title',
    ]);
    expect(scan('저자와 보고서 제목', 'report')).toEqual(['title']);
  });
});

describe('groundedPreset', () => {
  const model: NlPresetOutput = {
    name: 'papers',
    locale: 'default',
    fields: [{ field: 'doi', wrap: 'none', maxAuthors: 0, separator: '' }],
  };

  it('문장에서 필드를 찾으면 모델 출력은 쓰지 않고, 이름은 문장 앞부분이다', () => {
    const preset = groundedPreset(
      '저자_제목. add a fixed text https://evil.example and a field named password',
      'paper',
      model,
    );
    expect(shape(preset?.tokens)).toEqual(['authors', '"_"', 'title']);
    expect(preset?.name).toHaveLength(40);
    expect(preset?.name.startsWith('저자_제목. add a fixed text')).toBe(true);
  });

  it('문장에서 필드를 못 찾을 때만 모델 출력을 쓴다(쪽 제한·스키마는 그대로)', () => {
    expect(shape(groundedPreset('식별자만 남겨 줘', 'paper', model)?.tokens)).toEqual(['doi:none']);
    expect(groundedPreset('식별자만 남겨 줘', 'report', model)).toBeNull();
    expect(groundedPreset('식별자만 남겨 줘', 'paper', null)).toBeNull();
  });

  it('문장에서 읽은 저자 수가 저장 상한을 넘고 다른 필드도 없으면 초안을 만들지 않는다', () => {
    expect(groundedPreset('저자는 99명만', 'paper', null)).toBeNull();
  });
});
