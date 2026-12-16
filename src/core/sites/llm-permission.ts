// LLM 제공자의 호스트 권한(5.10). 사이트 쪽(allowed-registration)과 LLM 쪽(연결 화면·외부 제공자)이 같이 쓴다.
// 사이트 쪽은 core/llm을 가져오지 않으므로(LLM 경계) 여기에 둔다.

/**
 * LLM 연결 화면이 호스트 권한을 받기 직전에 적는 의도(세션). 권한 추가 처리기(allowed-registration)가 이 권한을
 * 허용 사이트로 적지 않게 한다(적으면 그 주소에 콘텐츠 스크립트가 등록된다).
 */
export const LLM_PERMISSION_INTENT_KEY = 'llmPermissionIntent';
/** 고정 제공자의 출처는 의도가 없어도 허용 사이트로 적지 않는다 */
export const LLM_FIXED_ORIGINS = [
  'https://api.openai.com',
  'https://api.anthropic.com',
  'https://generativelanguage.googleapis.com',
] as const;

/** LLM 제공자 출처의 호스트 권한 패턴. 화면의 permissions.request와 백그라운드의 permissions.contains가 같이 쓴다 */
export function llmPermissionPatterns(origin: string): string[] {
  return [`${origin}/*`];
}
