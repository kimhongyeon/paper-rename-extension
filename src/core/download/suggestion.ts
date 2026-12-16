// 다운로드 파일명 제안의 형식과 최종 검사.

export type ConflictAction = 'uniquify' | 'overwrite' | 'prompt';

export interface FilenameSuggestion {
  filename: string;
  conflictAction: ConflictAction;
}

const CONFLICT_ACTIONS: readonly ConflictAction[] = ['uniquify', 'overwrite', 'prompt'];
const MAX_FILENAME_LENGTH = 400;

/**
 * 크롬에 넘기기 전 마지막 검사. 통과하지 못하면 null을 돌려준다.
 * 상위 폴더 탈출(`..` 조각), 절대 경로(선행 슬래시), 제어 문자·예약 문자, 400자 초과를 거부한다.
 */
export function validSuggestion(suggestion: unknown): FilenameSuggestion | null {
  if (!suggestion || typeof suggestion !== 'object') return null;
  const value = suggestion as { filename?: unknown; conflictAction?: unknown };
  const { filename } = value;
  if (
    typeof filename !== 'string' ||
    filename.length > MAX_FILENAME_LENGTH ||
    !filename.trim() ||
    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(filename) ||
    /^[\\/]/.test(filename) ||
    // eslint-disable-next-line no-control-regex -- 제어 문자를 거부하는 것이 목적이다.
    /[\x00-\x1f<>:"|?*]/.test(filename)
  ) {
    return null;
  }
  const conflictAction = CONFLICT_ACTIONS.includes(value.conflictAction as ConflictAction)
    ? (value.conflictAction as ConflictAction)
    : 'uniquify';
  return { filename, conflictAction };
}
