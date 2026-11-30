import { describe, expect, it } from 'vitest';
import * as paperConstants from '../../../src/legacy/paper/constants';
import * as reportConstants from '../../../src/legacy/report/constants';
import { messageSide, PAPER_MESSAGES, REPORT_MESSAGES } from '../../../src/core/messaging/messages';

describe('messages', () => {
  it('이식한 코드의 메시지 이름과 같다(공존 프로토콜용 COOP_STATUS 제외)', () => {
    const { COOP_STATUS: _p, ...paper } = paperConstants.MESSAGES;
    const { COOP_STATUS: _r, ...report } = reportConstants.MESSAGES;
    expect(paper).toEqual(PAPER_MESSAGES);
    expect(report).toEqual(REPORT_MESSAGES);
  });

  it('모든 메시지 이름에 쪽을 가리는 접두사가 있다', () => {
    for (const type of Object.values(PAPER_MESSAGES)) expect(messageSide({ type })).toBe('paper');
    for (const type of Object.values(REPORT_MESSAGES)) expect(messageSide({ type })).toBe('report');
  });

  it('모르는 메시지는 어느 쪽도 아니다', () => {
    expect(messageSide({ type: 'report-metadata-extracted' })).toBeNull();
    expect(messageSide({ type: 1 })).toBeNull();
    expect(messageSide(null)).toBeNull();
    expect(messageSide('paper-rename-x')).toBeNull();
  });
});
