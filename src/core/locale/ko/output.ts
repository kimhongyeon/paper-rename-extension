// 한국어 출력 서식 (PLAN.md 10.2, 4.4). 4.4 전 템플릿 엔진(core/format/template·authors)에 있던 글자를 그대로 옮겼다.
import type { OutputLocale } from '../output';

export const koOutput: OutputLocale = {
  id: 'ko',
  authorOverflow: (first, total) => `${first} 외 ${total - 1}명`,
  authorJoiner: '·',
  pages: (page) => `${page}쪽`,
  // legacy 논문 엔진의 권호 표기: "권(호)". 권이나 호 하나만 있고 숫자면 "제N호"로 통일한다.
  volumeIssue(volume, issue) {
    // dCollection·RISS의 0은 없는 권·호 자리다. 0으로 명시된 경우 남은 단위를 보존한다.
    if (volume === '0') volume = '';
    if (issue === '0') return /^\d+$/.test(volume) ? `제${volume}권` : volume;
    if (volume && issue) return `${volume}(${issue})`;
    if (/^\d+$/.test(volume) && !issue) return `제${volume}호`;
    if (/^\d+$/.test(issue) && !volume) return `제${issue}호`;
    return volume || issue || '';
  },
  defaultName: (type) => (type === 'report' ? '보고서' : '논문'),
  titleWrap: (type) => (type === 'report' ? 'none' : type === 'thesis' ? 'double-corner' : 'single-corner'),
  journalWrap: 'double-corner',
};
