// B11(3.10): 팝업에서 고친 서지의 순수 함수들.
import { describe, expect, it } from 'vitest';
import {
  applyUserEdits,
  fieldSources,
  paperKeyOf,
  parseUserEdits,
  parseUserEditsMap,
  putUserEdits,
  USER_EDITS_MAX,
} from '../../../src/core/match/user-edits';

const extractId = (url: string) => {
  const match = url.match(/control_no=(\w+)/);
  return match ? `control_no:${match[1]}` : '';
};

describe('paperKeyOf', () => {
  it('DOI가 있으면 DOI 하나로 정한다', () => {
    expect(
      paperKeyOf(
        {
          pageUrl: 'https://www.riss.kr/d?control_no=A1',
          metadata: { doi: 'https://doi.org/10.1/ABC', titleMain: '제목' },
        },
        extractId,
      ),
    ).toBe('doi:10.1/abc');
  });

  it('없으면 논문 번호(호스트 포함) 또는 페이지 주소에 원래 제목을 붙인다', () => {
    expect(
      paperKeyOf(
        { pageUrl: 'https://www.riss.kr/d?control_no=A1#top', metadata: { titleMain: '고구려 산성 연구' } },
        extractId,
      ),
    ).toBe('id:www.riss.kr:control_no:A1|고구려산성연구');
    expect(paperKeyOf({ pageUrl: 'https://x.example/a?b=1#c', metadata: { titleMain: 'Some Title' } }, extractId)).toBe(
      'url:https://x.example/a?b=1|sometitle',
    );
    expect(paperKeyOf({ pageUrl: 'https://x.example/a' }, extractId)).toBe('url:https://x.example/a');
  });

  it('같은 목록 주소의 두 행은 열쇠가 다르다', () => {
    const list = 'https://www.riss.kr/search/Search.do?control_no=LIST';
    expect(paperKeyOf({ pageUrl: list, metadata: { titleMain: '첫째' } }, extractId)).not.toBe(
      paperKeyOf({ pageUrl: list, metadata: { titleMain: '둘째' } }, extractId),
    );
  });

  it('정할 수 없으면 빈 문자열(http(s)가 아닌 주소도)', () => {
    expect(paperKeyOf({ pageUrl: 'javascript:alert(1)' }, extractId)).toBe('');
    expect(paperKeyOf({}, extractId)).toBe('');
    expect(paperKeyOf(null, extractId)).toBe('');
  });
});

describe('parseUserEdits', () => {
  it('공백을 정리하고 빈 저자는 뺀다', () => {
    expect(parseUserEdits({ titleMain: '  고친   제목 ', authors: ['김철수', ' ', '박영희'] })).toEqual({
      titleMain: '고친 제목',
      authors: ['김철수', '박영희'],
    });
  });

  it('모르는 필드, 문자열이 아닌 값, 너무 긴 값은 받지 않는다', () => {
    expect(parseUserEdits({ doi: '10.1/x' })).toBeNull();
    expect(parseUserEdits({ year: 2025 })).toBeNull();
    expect(parseUserEdits({ titleMain: 'x'.repeat(501) })).toBeNull();
    expect(parseUserEdits({ authors: Array.from({ length: 51 }, () => 'a') })).toBeNull();
    expect(parseUserEdits('제목')).toBeNull();
  });
});

describe('putUserEdits·parseUserEditsMap', () => {
  it('빈 수정이면 지운다', () => {
    const map = putUserEdits({}, 'url:https://a.example/', { titleMain: '제목' }, 1);
    expect(Object.keys(putUserEdits(map, 'url:https://a.example/', {}, 2))).toEqual([]);
  });

  it(`${USER_EDITS_MAX}개를 넘으면 가장 오래된 것부터 지운다`, () => {
    let map = {};
    for (let i = 0; i <= USER_EDITS_MAX; i++)
      map = putUserEdits(map, `url:https://a.example/${i}`, { year: '2025' }, i);
    expect(Object.keys(map)).toHaveLength(USER_EDITS_MAX);
    expect(Object.keys(map)).not.toContain('url:https://a.example/0');
  });

  it('저장된 묶음에서 맞지 않는 항목은 버린다', () => {
    const map = parseUserEditsMap({
      'url:https://a.example/': { fields: { titleMain: '제목' }, at: 1 },
      'evil:key': { fields: { titleMain: '제목' }, at: 1 },
      'url:https://b.example/': { fields: { bad: 1 }, at: 1 },
      'url:https://c.example/': { fields: {}, at: 'x' },
    });
    expect(Object.keys(map)).toEqual(['url:https://a.example/']);
    expect(Object.getPrototypeOf(parseUserEditsMap({ __proto__: { polluted: true } }))).toBeNull();
    expect(parseUserEditsMap([])).toEqual({});
  });
});

describe('applyUserEdits', () => {
  const thesis = {
    titleMain: '제목',
    publisher: '',
    thesisInstitution: '서울대학교',
    thesisDept: '고고학과',
    thesisDegree: '석사',
  };

  it('고친 값만 바꾸고 원본은 그대로 둔다', () => {
    const result = applyUserEdits(thesis, { titleMain: '고친 제목' });
    expect(result.titleMain).toBe('고친 제목');
    expect(result.thesisInstitution).toBe('서울대학교');
    expect(thesis.titleMain).toBe('제목');
  });

  it('발행기관이나 학술지·권호를 고치면 학위 필드를 비운다(legacy 팝업과 같다)', () => {
    expect(applyUserEdits(thesis, { publisher: '한국고고학회' }).thesisInstitution).toBe('');
    expect(applyUserEdits(thesis, { journalName: '학술지' }).thesisDegree).toBe('');
    expect(applyUserEdits(thesis, { journalName: '' }).thesisDegree).toBe('석사');
  });
});

it('fieldSources: 사용자 > Crossref > 페이지, 빈 값은 넣지 않는다', () => {
  expect(
    fieldSources(
      { titleMain: '제목', journalName: '학술지', volume: '3', authors: [], crossrefFields: ['volume'] },
      { journalName: '고친 학술지', issue: '' },
    ),
  ).toEqual({ titleMain: 'page', journalName: 'user', volume: 'crossref', issue: 'user' });
});
