import { defineBackground } from '#imports';
import { browser } from 'wxt/browser';
import { createActionState, startBackground, type ExtensionApi } from '../core/background/start';
import { createPaperBackground } from '../legacy/paper/background-core';
import { createReportBackground } from '../legacy/report/background-core';

export default defineBackground(() => {
  const api = browser as unknown as ExtensionApi;
  const action = createActionState(api);
  const paper = createPaperBackground({ onEnabledChange: (enabled: boolean) => action.report('paper', enabled) });
  const report = createReportBackground({ onEnabledChange: (enabled: boolean) => action.report('report', enabled) });
  startBackground(api, { paper, report });
});
