// 파일명 바이트 상한(화면·서비스 워커가 같이 쓴다. 6.9에서 팝업 format.ts에서 옮겼다: 백그라운드가 화면 i18n을 끌어오지 않게).
/**
 * 파일명 한 조각의 UTF-8 바이트 상한. macOS·리눅스는 255바이트, Windows는 문자 수가 먼저 걸리므로 0(상한 없음).
 * 백그라운드(paper-background의 detectFilenameByteLimit)와 같은 규칙이다.
 */
export function filenameByteLimit(platform: string = navigatorPlatform()): number {
  return /^win|windows/i.test(platform) ? 0 : 235;
}

function navigatorPlatform(): string {
  try {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return String(nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '');
  } catch {
    return '';
  }
}
