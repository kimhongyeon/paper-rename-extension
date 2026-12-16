import { useEffect, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { INBOX_STARTUP_ACCESS_KEY, parseStartupAccess } from '../../core/library/startup-access';
import { folderStatus, type FolderStatus } from '../../core/library/folder-status';
import { AUTO_FIX_STORAGE_KEY } from '../../core/library/auto-fix';
import { folderAccess, requestFolderAccess, type StoredFolder } from '../../core/library/folder-store';
import { inboxStore, ORGANIZER, OrganizerSettings, RESUME_ORGANIZER } from '../../core/library/organizer-config';
import { AUTO_INBOX, prepareFolder, probeFolder } from '../../core/download/folder-probe';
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
  const [store] = useState(inboxStore);
  const [box] = useState(() => createBrowserLibraryApi(store, undefined, 'organizer-inbox'));
  const [path, setPath] = useState('');
  const blocked = rootStatus === 'needs-permission' || rootStatus === 'unusable';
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
          setPath(cfg.directPath ?? '');
          setActive(true);
          setEditing(true);
        }
      })
      .catch(() => setError(t('options.library.folderReadFailed')));
    return () => {
      live = false;
    };
  }, [box, root]);
  const prepare = async (relative?: string) => {
    setBusy(true);
    setError('');
    try {
      const { folder, directPath } = await prepareFolder(root, await box.load(), relative);
      setInbox(folder);
      setDraft({ ...draft, directPath });
      setEditing(true);
      setReady(!!folder);
      setPersistent(false);
    } catch {
      setError(t('organizer.checkFailed'));
    } finally {
      setBusy(false);
    }
  };
  const pick = async (auto: boolean) => {
    setBusy(true);
    setError('');
    try {
      const result = await box.pick(false);
      if (!result.ok) {
        if (result.reason !== 'aborted') setError(t('options.library.pickFailed'));
        return;
      }
      const folder = result.folder;
      if (
        (auto && folder.name !== AUTO_INBOX) ||
        (await folderAccess(folder.handle)) !== 'granted' ||
        !(await probeFolder(folder.name, folder))
      ) {
        setError(t('organizer.wrongFolder'));
        return;
      }
      setPath('');
      setDraft({ ...draft, directPath: undefined });
      setInbox(folder);
      setPersistent(false);
      setReady(true);
    } catch {
      setError(t('organizer.checkFailed'));
    } finally {
      setBusy(false);
    }
  };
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
        await store.save(inbox!.handle, inbox!.pickedAt);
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
        <>
          <p className="text-xs text-text-muted">{t('organizer.probe')}</p>
          <Button variant="primary" className="self-start" disabled={busy || blocked} onClick={() => prepare()}>
            {t('organizer.link', { name: root.name })}
          </Button>
        </>
      ) : (
        <>
          {draft.directPath ? (
            <p className="text-sm">{t('organizer.direct', { path: draft.directPath })}</p>
          ) : !inbox ? (
            <>
              <p className="text-sm">{t('organizer.help', { name: AUTO_INBOX })}</p>
              <Button className="self-start" disabled={busy} onClick={() => pick(true)}>
                {t('organizer.grant', { name: AUTO_INBOX })}
              </Button>
            </>
          ) : (
            <>
              {!ready && (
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
              <div className="space-y-1 text-xs text-text-muted">
                <p>
                  {t('organizer.inboxStatus', { name: inbox.name })}{' '}
                  {t(!ready ? 'organizer.needsAccess' : persistent ? 'organizer.kept' : 'organizer.unconfirmed')}
                </p>
                {active && (
                  <p className="font-medium text-text">
                    {t(
                      !ready || blocked
                        ? 'organizer.permissionHint'
                        : persistent && rootStatus === 'persistent'
                          ? 'organizer.bothKept'
                          : 'organizer.keepHint',
                    )}
                  </p>
                )}
              </div>
            </>
          )}
          {(!active || !draft.directPath) && (
            <details className="space-y-2 text-xs">
              <summary className="cursor-pointer">{t('organizer.advanced')}</summary>
              {inbox && !draft.directPath && (
                <strong>
                  {inbox.name} → {root.name}
                </strong>
              )}
              {!active && (
                <div className="flex flex-col items-start gap-2">
                  <label>
                    {t('organizer.relative')}{' '}
                    <input
                      className="rounded border border-border p-1"
                      value={path}
                      onChange={(e) => setPath(e.target.value)}
                      placeholder={'Research/' + root.name}
                    />
                  </label>
                  <Button size="sm" disabled={busy || blocked} onClick={() => prepare(path.trim() || undefined)}>
                    {t('organizer.check')}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => pick(false)}>
                    {t(inbox && !draft.directPath ? 'organizer.change' : 'organizer.inbox')}
                  </Button>
                </div>
              )}
            </details>
          )}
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
              disabled={
                busy || (!active && ((!draft.directPath && !ready) || blocked || (!draft.paper && !draft.report)))
              }
              onClick={toggle}
            >
              {t(active ? 'organizer.disable' : 'organizer.enable')}
            </Button>
          </div>
        </>
      )}
      {busy && <p role="status">{t('common.loading')}</p>}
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
