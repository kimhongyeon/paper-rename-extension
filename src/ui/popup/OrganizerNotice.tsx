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
  ORGANIZER_OFFERED,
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

export function OrganizerNotice({ open, setup = false }: { open: () => void; setup?: boolean }) {
  const [state, setState] = useState<'loading' | 'linked' | 'unlinked'>('loading');
  const [tip, setTip] = useState(false);
  const [recent, setRecent] = useState<Receipt[]>([]);
  const [needs, setNeeds] = useState<StoredFolder[]>([]);
  const [direct, setDirect] = useState(false);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const local = browser.storage.local;
    let live = true;
    async function load() {
      const data = await local.get([ORGANIZER, ORGANIZED, DISMISS_ORGANIZER, ORGANIZER_OFFERED]);
      const config = OrganizerSettings.safeParse(data[ORGANIZER]).data;
      const root = await createFolderStore().load();
      const inbox = config && (await inboxStore().load());
      const pending: StoredFolder[] = [];
      for (const folder of config?.directPath ? [root] : [root, inbox])
        if (folder && (await folderAccess(folder.handle)) !== 'granted') pending.push(folder);
      if (!live) return;
      setState(config && root?.pickedAt === config.root && inbox?.pickedAt === config.inbox ? 'linked' : 'unlinked');
      setDirect(!!config?.directPath);
      setNeeds(pending);
      setRecent(receipts(data[ORGANIZED]));
      setTip(!!data[ORGANIZER_OFFERED] && !data[DISMISS_ORGANIZER] && !config && !root);
    }
    const refresh = () => void load().catch(() => setState('unlinked'));
    refresh();
    const changed = (changes: Record<string, unknown>) => {
      if (changes[ORGANIZER_OFFERED] || changes[ORGANIZED] || changes[ORGANIZER]) refresh();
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
  if (setup && (state !== 'linked' || !folder))
    return (
      <p role="status" className="mx-3 text-sm">
        {t(
          state === 'loading'
            ? 'common.loading'
            : state === 'linked'
              ? direct
                ? 'organizer.singleNow'
                : 'organizer.accessNow'
              : 'organizer.missing',
        )}
      </p>
    );
  if (folder)
    return (
      <div role="alert" className="m-3 space-y-2 rounded-lg border border-border-strong p-3 text-sm">
        <p>{t('organizer.access', { name: setup ? needs.map((f) => f.name).join(' · ') : folder.name })}</p>
        {setup && (
          <p className="text-sm text-text-muted">{t(direct ? 'organizer.singleHint' : 'organizer.permissionHint')}</p>
        )}
        {denied && <p className="text-xs text-danger">{t('options.library.notGranted')}</p>}
        <Button
          variant={setup || state !== 'linked' ? 'primary' : 'secondary'}
          onClick={async () => {
            const granted = (await requestFolderAccess(folder.handle)) === 'granted';
            setDenied(!granted);
            if (!granted) return;
            // Chrome can grant both stored handles in a single prompt.
            const remaining: StoredFolder[] = [];
            for (const other of needs.slice(1))
              if ((await folderAccess(other.handle)) !== 'granted') remaining.push(other);
            setNeeds(remaining);
            if (!remaining.length) await browser.storage.session.set({ [RESUME_ORGANIZER]: Date.now() });
          }}
        >
          {t(setup ? 'organizer.allow' : 'organizer.resume')}
        </Button>
        {!setup && (
          <Button
            variant={state === 'linked' ? 'primary' : 'ghost'}
            onClick={
              state === 'linked'
                ? () => void browser.tabs.create({ url: browser.runtime.getURL('/options.html#folder-access') })
                : open
            }
          >
            {t(state === 'linked' ? 'organizer.keep' : 'options.tabLibrary')}
          </Button>
        )}
      </div>
    );
  if (recent.length && !tip)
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
    <div className="mx-3 my-2 flex items-center gap-2 rounded-lg bg-surface-sunken p-3 text-sm">
      <div className="flex-1">
        {t('organizer.nudge')}{' '}
        <button
          className="mt-1 block font-semibold underline underline-offset-2"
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
