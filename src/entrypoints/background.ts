import { defineBackground } from '#imports';
import { browser } from 'wxt/browser';
import { createActionState, startBackground, type ExtensionApi } from '../core/background/start';
import { createPaperBackground } from '../core/background/paper-background';
import { createReportBackground } from '../core/background/report-background';
import { startAllowedRegistration, type RegistrationApi } from '../core/sites/allowed-registration';
import { migrateLegacySettings } from '../core/config/migrate-legacy';
import { createLlmBackground } from '../core/background/llm-background';
import { createVaultBackground, type VaultBackgroundApi } from '../core/background/vault-background';
import { createLlmClient } from '../core/llm/client';
import { createChromeBuiltinProvider } from '../core/llm/providers/chrome-builtin';
import { LLM_TASKS } from '../core/llm/tasks';
import { paperKeyOf } from '../core/match/user-edits';

export default defineBackground(() => {
  const api = browser as unknown as ExtensionApi;
  const action = createActionState(api);
  const paper = createPaperBackground({ onEnabledChange: (enabled: boolean) => action.report('paper', enabled) });
  const report = createReportBackground({ onEnabledChange: (enabled: boolean) => action.report('report', enabled) });
  // 5.1(PLAN.md 11.3): LLM 래퍼와 메시지 경로. 5.2: 크롬 내장 모델(서비스 워커에서 바로 쓴다). 외부 모델은 5.9에서 더한다.
  // 5.4: 자동 실행의 AI 추정은 논문 쪽 저장소에 넣는다(논문 쪽은 core/llm을 모른다).
  const llm = createLlmBackground({
    client: createLlmClient({ providers: { builtin: createChromeBuiltinProvider() } }),
    tasks: LLM_TASKS,
    // 5.8: 키 보관소. 시작할 때마다 storage.local을 확장 화면 전용으로 막는다(vault-background).
    vault: createVaultBackground(browser as unknown as VaultBackgroundApi),
    estimates: {
      keyFor: (pageUrl, doi, title) =>
        paperKeyOf({ pageUrl, metadata: { doi, titleMain: title } }, paper.extractPaperId),
      has: paper.hasLlmEstimate,
      save: paper.saveLlmEstimate,
    },
  });
  startBackground(api, { paper, report, llm });
  // 3.10(PLAN.md 9.4): 통합 설정이 없으면 옛 키에서 한 번 만든다. 끝나기 전의 다운로드는 런타임이 옛 키에서
  // 같은 규칙으로 읽으므로(core/config/runtime-settings) 기다리지 않는다. 실패하면 다음 시작에서 다시 한다.
  void migrateLegacySettings().catch(() => undefined);
  // 2.10(PLAN.md S8.3): 허용 사이트의 권한·콘텐츠 스크립트 등록을 맞춘다.
  startAllowedRegistration(browser as unknown as RegistrationApi);
});
