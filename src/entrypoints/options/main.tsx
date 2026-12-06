// 옵션 페이지 진입점 (PLAN.md 9.5, 3.11). 화면은 src/ui/options에 있다.
import '../../core/config/zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles/app.css';
import { applyDocumentLocale, t } from '../../ui/i18n';
import { OptionsApp } from '../../ui/options/OptionsApp';

applyDocumentLocale(t('optionsTitle'));

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <OptionsApp />
  </StrictMode>,
);
