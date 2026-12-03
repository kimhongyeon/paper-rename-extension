import { defineBackground } from '#imports';
import { browser } from 'wxt/browser';
import { createActionState, startBackground, type ExtensionApi } from '../core/background/start';
import { createPaperBackground } from '../core/background/paper-background';
import { createReportBackground } from '../core/background/report-background';
import { startAllowedRegistration, type RegistrationApi } from '../core/sites/allowed-registration';
import { migrateLegacySettings } from '../core/config/migrate-legacy';
import { createLlmBackground } from '../core/background/llm-background';
import { createLlmClient } from '../core/llm/client';
import { LLM_TASKS } from '../core/llm/tasks';

export default defineBackground(() => {
  const api = browser as unknown as ExtensionApi;
  const action = createActionState(api);
  const paper = createPaperBackground({ onEnabledChange: (enabled: boolean) => action.report('paper', enabled) });
  const report = createReportBackground({ onEnabledChange: (enabled: boolean) => action.report('report', enabled) });
  // 5.1(PLAN.md 11.3): LLM 래퍼와 메시지 경로. 제공자는 5.2(내장)·5.9(외부)에서 더한다. 그 전에는 '쓸 수 없음'이다.
  const llm = createLlmBackground({ client: createLlmClient({ providers: {} }), tasks: LLM_TASKS });
  startBackground(api, { paper, report, llm });
  // 3.10(PLAN.md 9.4): 통합 설정이 없으면 옛 키에서 한 번 만든다. 끝나기 전의 다운로드는 런타임이 옛 키에서
  // 같은 규칙으로 읽으므로(core/config/runtime-settings) 기다리지 않는다. 실패하면 다음 시작에서 다시 한다.
  void migrateLegacySettings().catch(() => undefined);
  // 2.10(PLAN.md S8.3): 허용 사이트의 권한·콘텐츠 스크립트 등록을 맞춘다.
  startAllowedRegistration(browser as unknown as RegistrationApi);
});
