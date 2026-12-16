import { useEffect, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { INBOX_STARTUP_ACCESS_KEY, parseStartupAccess } from '../../core/library/startup-access';
import { folderStatus, type FolderStatus } from '../../core/library/folder-status';
import { AUTO_FIX_STORAGE_KEY } from '../../core/library/auto-fix';
import { folderAccess, requestFolderAccess, type StoredFolder } from '../../core/library/folder-store';
import { inboxStore, ORGANIZER, OrganizerSettings, RESUME_ORGANIZER } from '../../core/library/organizer-config';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { createBrowserLibraryApi } from './library-api';

export function OrganizerPanel({
  root,
  rootStatus,
  legacy,
}: {
  root: StoredFolder;
  rootStatus: FolderStatus;
  legacy: ReactNode;
}) {
  const [box] = useState(() => createBrowserLibraryApi(inboxStore(), undefined, 'organizer-inbox'));
  const [inbox, setInbox] = useState<StoredFolder | null>(null);
  const [ready, setReady] = useState(false);
  const [persistent, setPersistent] = useState(false);
  const [active, setActive] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<OrganizerSettings>({
    root: root.pickedAt,
    inbox: 0,
    paper: true,
    report: true,
    mode: 'existing',
    notify: true,
    external: false,
  });
  useEffect(() => {
    let live = true;
    void browser.storage.local
      .get([ORGANIZER, INBOX_STARTUP_ACCESS_KEY])
      .then(async (data) => {
        const cfg = OrganizerSettings.safeParse(data[ORGANIZER]).data;
        if (!cfg) return;
        const folder = await box.load();
        const access = folder && (await folderAccess(folder.handle));
        if (!live) return;
        setInbox(folder);
        setReady(access === 'granted');
        setPersistent(
          folderStatus(folder, access, parseStartupAccess(data[INBOX_STARTUP_ACCESS_KEY])) === 'persistent',
        );
        if (cfg.root === root.pickedAt && cfg.inbox === folder?.pickedAt) {
          setDraft(cfg);
          setActive(true);
          setEditing(true);
        }
      })
      .catch(() => setError(t('options.library.folderReadFailed')));
    return () => {
      live = false;
    };
  }, [box, root]);
  const pick = async () => {
    const result = await box.pick();
    if (!result.ok) {
      if (result.reason !== 'aborted') setError(t('options.library.pickFailed'));
      return;
    }
    const folder = result.folder;
    setInbox(folder);
    setPersistent(false);
    setReady((await folderAccess(folder.handle)) === 'granted');
    setError('');
  };
  const same = inbox?.name.normalize('NFC') === root.name.normalize('NFC');
  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      if (active) {
        await browser.storage.local.remove(ORGANIZER);
      } else {
        const notify =
          draft.notify && (await browser.permissions.request({ permissions: ['notifications'] }).catch(() => false));
        if (draft.notify && !notify) setError(t('organizer.denied'));
        setDraft({ ...draft, notify });
        await browser.storage.local.set({
          [ORGANIZER]: { ...draft, notify, inbox: inbox!.pickedAt, external: draft.mode !== 'flat' && draft.external },
          [AUTO_FIX_STORAGE_KEY]: { enabled: false },
        });
      }
      setActive(!active);
    } catch {
      setError(t('options.library.autoFix.saveFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4" data-organizer>
      <h2 className="text-sm font-semibold">{t('organizer.title')}</h2>
      <p className="text-xs text-text-muted">{t('organizer.intro')}</p>
      {!editing ? (
        <Button variant="primary" className="self-start" onClick={() => setEditing(true)}>
          {t('organizer.link', { name: root.name })}
        </Button>
      ) : (
        <>
          {!active && <p className="text-xs">{t('organizer.help')}</p>}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {inbox && (
              <strong>
                {inbox.name} → {root.name}
              </strong>
            )}
            {!active && (
              <Button size="sm" onClick={pick}>
                {t(inbox ? 'organizer.change' : 'organizer.inbox')}
              </Button>
            )}
            {inbox && !ready && (
              <Button
                onClick={async () => {
                  if ((await requestFolderAccess(inbox.handle)) === 'granted') {
                    setReady(true);
                    await browser.storage.session.set({ [RESUME_ORGANIZER]: Date.now() });
                  }
                }}
              >
                {t('options.library.request')}
              </Button>
            )}
          </div>
          {inbox && (
            <div className="space-y-1 text-xs text-text-muted">
              <p>
                {t('organizer.inboxStatus', { name: inbox.name })}{' '}
                {t(!ready ? 'organizer.needsAccess' : persistent ? 'organizer.kept' : 'organizer.unconfirmed')}
              </p>
              {active && (
                <p className="font-medium text-text">
                  {t(
                    !ready || rootStatus === 'needs-permission' || rootStatus === 'unusable'
                      ? 'organizer.permissionHint'
                      : persistent && rootStatus === 'persistent'
                        ? 'organizer.bothKept'
                        : 'organizer.keepHint',
                  )}
                </p>
              )}
            </div>
          )}
          {same && <p role="alert">{t('organizer.missing')}</p>}
          <fieldset disabled={active || busy} className="flex flex-col gap-2 text-sm">
            <div className="flex gap-4">
              {(['paper', 'report'] as const).map((k) => (
                <label key={k} className="flex items-center gap-2">
                  <input type="checkbox" checked={draft[k]} onChange={() => setDraft({ ...draft, [k]: !draft[k] })} />
                  {t(k === 'paper' ? 'organizer.paper' : 'organizer.report')}
                </label>
              ))}
            </div>
            <label className="flex flex-wrap items-center gap-3">
              {t('organizer.mode')}
              <select
                className="rounded-md border border-border bg-surface px-2 py-1.5"
                value={draft.mode}
                onChange={(e) => setDraft({ ...draft, mode: e.target.value as OrganizerSettings['mode'] })}
              >
                <option value="flat">{t('organizer.flat')}</option>
                <option value="existing">{t('organizer.existing')}</option>
                <option value="create">{t('organizer.create')}</option>
              </select>
            </label>
            {draft.mode !== 'flat' && (
              <>
                <p className="text-xs text-text-muted">
                  {t('organizer.hierarchy')} {draft.mode === 'create' && t('organizer.limits')}
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.external}
                    onChange={() => setDraft({ ...draft, external: !draft.external })}
                  />
                  {t('organizer.external')}
                </label>
                {draft.external && <p className="text-xs text-text-muted">{t('organizer.privacy')}</p>}
              </>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.notify}
                onChange={() => setDraft({ ...draft, notify: !draft.notify })}
              />
              {t('organizer.notify')}
            </label>
          </fieldset>
          {!active && (
            <div className="space-y-1 text-xs text-text-muted">
              <p>{t('organizer.local')}</p>
              <p>{t('organizer.safety')}</p>
              <p>{t('organizer.conflict')}</p>
            </div>
          )}
          <div className="flex items-center gap-3 text-sm">
            {active && <strong>{t('organizer.active')}</strong>}
            <Button
              variant={active ? 'secondary' : 'primary'}
              disabled={busy || (!active && (!ready || same || (!draft.paper && !draft.report)))}
              onClick={toggle}
            >
              {t(active ? 'organizer.disable' : 'organizer.enable')}
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {!active && (
        <details>
          <summary className="cursor-pointer text-xs text-text-muted">{t('organizer.legacy')}</summary>
          {legacy}
        </details>
      )}
    </section>
  );
}
