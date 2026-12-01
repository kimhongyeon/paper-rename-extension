import { defineBackground } from '#imports';
import { browser } from 'wxt/browser';
import { createActionState, startBackground, type ExtensionApi } from '../core/background/start';
import { createPaperBackground } from '../core/background/paper-background';
import { createReportBackground } from '../core/background/report-background';
import { startAllowedRegistration, type RegistrationApi } from '../core/sites/allowed-registration';

export default defineBackground(() => {
  const api = browser as unknown as ExtensionApi;
  const action = createActionState(api);
  const paper = createPaperBackground({ onEnabledChange: (enabled: boolean) => action.report('paper', enabled) });
  const report = createReportBackground({ onEnabledChange: (enabled: boolean) => action.report('report', enabled) });
  startBackground(api, { paper, report });
  // 2.10(PLAN.md S8.3): 허용 사이트의 권한·콘텐츠 스크립트 등록을 맞춘다.
  startAllowedRegistration(browser as unknown as RegistrationApi);
});
