// 옵션 페이지 진입점 (PLAN.md 9.5, 3.11). 화면은 src/ui/options에 있다.
import '../../core/config/zod-jitless';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles/app.css';
import { applyDocumentLocale, t } from '../../ui/i18n';
import { OrganizerNotice } from '../../ui/popup/OrganizerNotice';
import { Button } from '../../ui/components/Button';
import { OptionsApp } from '../../ui/options/OptionsApp';

applyDocumentLocale(t('optionsTitle'));

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    {location.hash === '#folder-access' ? (
      <main className="mx-auto mt-[12vh] max-w-md space-y-5 px-4">
        <h1 className="mx-3 text-xl font-semibold">{t('organizer.keep')}</h1>
        <OrganizerNotice setup open={window.close} />
        <Button className="mx-3" onClick={window.close.bind(window)}>
          {t('popup.modelOffer.close')}
        </Button>
      </main>
    ) : (
      <OptionsApp />
    )}
  </StrictMode>,
);
