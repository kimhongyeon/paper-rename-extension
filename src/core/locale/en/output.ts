// 영어 출력 서식 (PLAN.md 10.2, 4.4). 4.4 전에는 저자 축약("et al.")·쪽(숫자만)·기본 이름만 영어였고
// 권호("제N호")와 괄호(「」『』)는 한국어 그대로였다.
// - 제목은 영어 인용 관례대로 따옴표(“”). 학술지는 기울임을 파일명에 쓸 수 없어 괄호 없이 둔다.
// - 저자 구분자는 " & ": 필드 구분자 ", "와 겹치지 않게 한다.
import type { OutputLocale } from '../output';

export const enOutput: OutputLocale = {
  id: 'en',
  authorOverflow: (first) => `${first} et al.`,
  authorJoiner: ' & ',
  pages: (page) => (/\d\s*-\s*\d/.test(page) ? `pp. ${page}` : `p. ${page}`),
  volumeIssue(volume, issue) {
    if (volume && issue) return `${volume}(${issue})`;
    if (/^\d+$/.test(volume) && !issue) return `vol. ${volume}`;
    if (/^\d+$/.test(issue) && !volume) return `no. ${issue}`;
    return volume || issue || '';
  },
  defaultName: (type) => (type === 'report' ? 'report' : 'paper'),
  titleWrap: (type) => (type === 'report' ? 'none' : 'quotes'),
  journalWrap: 'none',
};
