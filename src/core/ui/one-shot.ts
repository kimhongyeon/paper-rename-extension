// 미등록 사이트의 일회성 추출 (PLAN.md S8.2).
// 사용자가 툴바 아이콘을 눌러 팝업을 열면 activeTab으로 그 탭에 한 번 접근할 수 있다. 콘텐츠 스크립트가 없는 탭이면
// 같은 콘텐츠 스크립트 파일을 한 번 넣는다(두 번 들어가도 entrypoints/content.ts의 표식이 한 번만 시작한다).
// 이렇게 시작한 콘텐츠 스크립트가 보내는 컨텍스트는 신뢰 등급 'one-shot'이 된다(trust.ts).
import { CONTENT_SCRIPT_FILE } from '../sites/allowed-registration';

/** 넣은 뒤 콘텐츠 스크립트가 응답할 때까지 다시 묻는 간격과 횟수. 미등록 사이트는 허용 목록을 300ms까지 기다린다. */
export const ONE_SHOT_RETRY_MS = 250;
export const ONE_SHOT_RETRIES = 6;

export interface ScriptingApi {
  scripting?: {
    executeScript(injection: { target: { tabId: number }; files: string[] }): Promise<unknown>;
  };
}

/** 콘텐츠 스크립트를 탭의 최상위 프레임에 넣는다. 넣을 수 없는 탭(크롬 설정, 웹 스토어 등)이면 false. */
export async function injectContentScript(api: ScriptingApi, tabId: number): Promise<boolean> {
  if (!api.scripting || !Number.isInteger(tabId)) return false;
  try {
    await api.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_FILE] });
    return true;
  } catch {
    return false;
  }
}
