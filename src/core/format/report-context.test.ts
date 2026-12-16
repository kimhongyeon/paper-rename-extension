import { expect, it } from 'vitest';
import { withDerivedContext } from './report-context';
it('제목이 없으면 일반 제목을 정리하며 입력이 없을 때는 빈 칸으로 둔다', () => {
  expect(withDerivedContext(null).reportTitle).toBe('');
  expect(withDerivedContext({ title: ' 경주   월성 ' }).reportTitle).toBe('경주 월성');
});
