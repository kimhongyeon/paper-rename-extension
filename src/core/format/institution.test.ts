// 5.7: 기관명·학술지명 정리는 글자를 떼기만 한다(결과는 입력의 부분열). 법인 표기는 둔다.
import { describe, expect, it } from 'vitest';
import { institutionChanges, tidyInstitution } from './institution';

/** a가 b에서 글자를 지워 얻을 수 있는가 */
function isSubsequence(a: string, b: string): boolean {
  let i = 0;
  for (const ch of b) if (ch === a[i]) i += 1;
  return i === a.length;
}

const CASES: Array<[string, string]> = [
  ['한국고고학회 (KAS)', '한국고고학회'],
  ['Journal of Archaeological Science (JAS)', 'Journal of Archaeological Science'],
  ['Elsevier (Amsterdam)', 'Elsevier'],
  ['한국고고학보 = Journal of Korean Archaeology', '한국고고학보'],
  ['한국성곽학보 (Journal of Korean Fortress Studies)', '한국성곽학보'],
  ['한국성곽학회  (KFS) ', '한국성곽학회'],
  ['Taylor & Francis,', 'Taylor & Francis'],
];

describe('tidyInstitution', () => {
  it.each(CASES)('%s → %s', (input, expected) => {
    expect(tidyInstitution(input)).toBe(expected);
    expect(isSubsequence(tidyInstitution(input), input)).toBe(true);
  });

  it.each([
    '(재)백제문화재단',
    '(사)한국문화유산협회',
    '서울대학교 대학원',
    '경기도자박물관·양주시',
    'Massachusetts Institute of Technology',
    'Rudolf Habelt Verlag',
    '국립문화재연구소',
    // 괄호 안이 약칭·지명·영문 병기가 아니면 둔다
    '한국대학교 고고학과 (석사)',
    'Proceedings of the 3rd Conference (2021)',
  ])('바꾸지 않는다: %s', (input) => {
    expect(tidyInstitution(input)).toBe(input);
  });
});

describe('institutionChanges', () => {
  it('바뀌는 칸만 앞뒤 값으로', () => {
    expect(
      institutionChanges({ publisher: '한국고고학회 (KAS)', journalName: '한국고고학보', titleMain: 'x' } as never),
    ).toEqual([{ field: 'publisher', before: '한국고고학회 (KAS)', after: '한국고고학회' }]);
    expect(institutionChanges({ publisher: '', journalName: undefined })).toEqual([]);
  });
});

it('기관명 뒤에 붙은 법인 표시도 보존한다', () => {
  expect(tidyInstitution('백제문화재단 (재)')).toBe('백제문화재단 (재)');
});
