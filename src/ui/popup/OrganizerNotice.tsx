import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  createFolderStore,
  folderAccess,
  requestFolderAccess,
  type StoredFolder,
} from '../../core/library/folder-store';
import {
  DISMISS_ORGANIZER,
  ORGANIZER,
  ORGANIZED,
  OrganizerSettings,
  receipts,
  RESUME_ORGANIZER,
  inboxStore,
  type Receipt,
} from '../../core/library/organizer-config';
import { t } from '../i18n';
import { Button } from '../components/Button';

export function OrganizerNotice({ open }: { open: () => void }) {
  const [tip, setTip] = useState(false);
  const [recent, setRecent] = useState<Receipt[]>([]);
  const [needs, setNeeds] = useState<StoredFolder[]>([]);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const local = browser.storage.local;
    let live = true;
    async function load() {
      const data = await local.get([ORGANIZER, ORGANIZED, DISMISS_ORGANIZER]);
      const config = OrganizerSettings.safeParse(data[ORGANIZER]).data;
      const root = await createFolderStore().load();
      const inbox = config && (await inboxStore().load());
      const pending: StoredFolder[] = [];
      for (const folder of [root, inbox])
        if (folder && (await folderAccess(folder.handle)) !== 'granted') pending.push(folder);
      if (!live) return;
      setNeeds(pending);
      setRecent(receipts(data[ORGANIZED]));
      setTip(!data[DISMISS_ORGANIZER] && !config);
    }
    const refresh = () => void load().catch(() => undefined);
    refresh();
    const changed = (changes: Record<string, unknown>) => {
      if (changes[ORGANIZED]) refresh();
    };
    browser.storage.onChanged.addListener(changed);
    return () => {
      live = false;
      browser.storage.onChanged.removeListener(changed);
    };
  }, []);
  const dismiss = () => {
    setTip(false);
    void browser.storage.local.set({ [DISMISS_ORGANIZER]: true });
  };
  const folder = needs[0];
  if (folder)
    return (
      <div role="alert" className="m-3 space-y-2 rounded-lg border border-border-strong p-3 text-sm">
        <p>{t('organizer.access', { name: folder.name })}</p>
        {denied && <p className="text-xs text-danger">{t('options.library.notGranted')}</p>}
        <Button
          variant="primary"
          onClick={async () => {
            const granted = (await requestFolderAccess(folder.handle)) === 'granted';
            setDenied(!granted);
            if (!granted) return;
            setNeeds(needs.slice(1));
            if (needs.length === 1) await browser.storage.session.set({ [RESUME_ORGANIZER]: Date.now() });
          }}
        >
          {t('organizer.resume')}
        </Button>
        <Button variant="ghost" onClick={open}>
          {t('options.tabLibrary')}
        </Button>
      </div>
    );
  if (recent.length)
    return (
      <details className="mx-3 my-2 text-xs">
        <summary className="cursor-pointer truncate font-medium">
          {t('organizer.recent')} · {recent[0]!.folder}
        </summary>
        <ul className="max-h-32 space-y-2 overflow-y-auto py-2">
          {recent.map((entry, i) => (
            <li key={i} className="break-all">
              {entry.status === 'failed' && <span className="text-danger">{t('organizer.failed')} · </span>}
              {entry.status === 'fallback' && <span>{t('organizer.fallback')} · </span>}
              <strong>{entry.folder}/</strong> {entry.file}
            </li>
          ))}
        </ul>
      </details>
    );
  if (!tip) return null;
  return (
    <div className="mx-3 my-2 flex items-center gap-2 rounded-lg bg-surface-sunken p-2 text-xs">
      <div className="flex-1">
        {t('organizer.nudge')}{' '}
        <button
          className="font-medium underline"
          onClick={() => {
            dismiss();
            open();
          }}
        >
          {t('organizer.setup')}
        </button>
      </div>
      <Button size="sm" variant="ghost" aria-label={t('organizer.dismiss')} onClick={dismiss}>
        ×
      </Button>
    </div>
  );
}
