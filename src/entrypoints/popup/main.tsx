// 팝업 진입점 (PLAN.md 9.5, 3.10). 화면은 src/ui/popup에 있다.
import '../../core/config/zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles/app.css';
import { applyDocumentLocale, t } from '../../ui/i18n';
import { browserPopupApi } from '../../ui/popup/api';
import { AutomaticAccess } from '../../ui/popup/AutomaticAccess';
import { App } from '../../ui/popup/App';

applyDocumentLocale(t('extName'));

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App api={browserPopupApi} />
    <AutomaticAccess />
  </StrictMode>,
);
