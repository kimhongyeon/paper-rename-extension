import { useEffect, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { INBOX_STARTUP_ACCESS_KEY, parseStartupAccess } from '../../core/library/startup-access';
import { folderStatus, type FolderStatus } from '../../core/library/folder-status';
import { AUTO_FIX_STORAGE_KEY } from '../../core/library/auto-fix';
import { folderAccess, requestFolderAccess, type StoredFolder } from '../../core/library/folder-store';
import { inboxStore, ORGANIZER, OrganizerSettings, RESUME_ORGANIZER } from '../../core/library/organizer-config';
import { AUTO_INBOX, prepareFolder, probeFolder } from '../../core/download/folder-probe';
import { AccessDialog } from '../llm/AccessDialog';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { createBrowserLibraryApi } from './library-api';

export function OrganizerPanel({
  root,
  rootStatus,
  legacy,
  newlyPicked = false,
}: {
  root: StoredFolder;
  rootStatus: FolderStatus;
  legacy: ReactNode;
  newlyPicked?: boolean;
}) {
  const [offer, setOffer] = useState(newlyPicked);
  const [awaitingPicker, setAwaitingPicker] = useState(false);
  const [store] = useState(inboxStore);
  const [box] = useState(() => createBrowserLibraryApi(store, undefined, 'organizer-inbox'));
  const [inside, setInside] = useState(false);
  const [path, setPath] = useState(root.name);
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
        if (!cfg || cfg.root !== root.pickedAt) return;
        const folder = await box.load();
        const access = folder && (await folderAccess(folder.handle));
        if (!live) return;
        setInbox(folder);
        setReady(access === 'granted');
        setPersistent(
          folderStatus(folder, access, parseStartupAccess(data[INBOX_STARTUP_ACCESS_KEY])) === 'persistent',
        );
        if (cfg.inbox === folder?.pickedAt) {
          setDraft(cfg);
          setInside(!!cfg.directPath);
          setPath(cfg.directPath ?? root.name);
          setActive(true);
          setEditing(true);
        }
      })
      .catch(() => setError(t('options.library.folderReadFailed')));
    return () => {
      live = false;
    };
  }, [box, root]);
  const enable = async (folder: StoredFolder, settings: OrganizerSettings) => {
    try {
      const notify =
        settings.notify && (await browser.permissions.request({ permissions: ['notifications'] }).catch(() => false));
      if (settings.notify && !notify) setError(t('organizer.denied'));
      const config = {
        ...settings,
        notify,
        inbox: folder.pickedAt,
        external: settings.mode !== 'flat' && settings.external,
      };
      await store.save(folder.handle, folder.pickedAt);
      await browser.storage.local.set({ [ORGANIZER]: config, [AUTO_FIX_STORAGE_KEY]: { enabled: false } });
      setDraft(config);
      setActive(true);
      setOffer(false);
    } catch {
      setError(t('options.library.autoFix.saveFailed'));
    }
  };
  const connect = async (folder: StoredFolder, directPath?: string) => {
    const settings = { ...draft, directPath };
    setDraft(settings);
    setInbox(folder);
    setPersistent(false);
    setReady(true);
    setEditing(true);
    setAwaitingPicker(false);
    if (offer) await enable(folder, settings);
  };
  const chooseInbox = async (auto: boolean) => {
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
    setInside(false);
    setPath(root.name);
    await connect(folder);
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      setError(t('organizer.checkFailed'));
    } finally {
      setBusy(false);
    }
  };
  const pick = (auto: boolean) => run(() => chooseInbox(auto));
  const prepare = () =>
    run(async () => {
      const { folder, directPath } = await prepareFolder(root, await box.load(), inside ? path.trim() : undefined);
      if (folder) return connect(folder, directPath);
      setEditing(true);
      setInbox(null);
      setReady(false);
      setDraft({ ...draft, directPath: undefined });
      if (offer) {
        // Try within the original click. If Chrome expires activation, leave the picker action in the dialog.
        setAwaitingPicker(true);
        await chooseInbox(true);
      }
    });
  const toggle = () =>
    run(async () => {
      if (!active) return enable(inbox!, draft);
      try {
        await browser.storage.local.remove(ORGANIZER);
        setActive(false);
      } catch {
        setError(t('options.library.autoFix.saveFailed'));
      }
    });
  const dismiss = () => {
    setOffer(false);
    setAwaitingPicker(false);
    setEditing(false);
    setError('');
  };
  const prompting = offer && !blocked && !active;
  const location = (
    <fieldset disabled={busy} className="space-y-2 text-sm">
      <legend className={prompting ? 'sr-only' : 'font-medium'}>{t('organizer.location', { name: root.name })}</legend>
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-1.5">
          <input type="radio" name="organizer-location" checked={!inside} onChange={() => setInside(false)} />
          {t('organizer.outside')}
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="organizer-location" checked={inside} onChange={() => setInside(true)} />
          {t('organizer.inside')}
        </label>
      </div>
      {inside && (
        <label className="flex flex-col gap-1 text-xs">
          {t('organizer.relative')}
          <input
            className="rounded border border-border bg-surface px-2 py-1.5 text-sm"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder={'Research/' + root.name}
          />
        </label>
      )}
    </fieldset>
  );
  const inboxGuide = (
    <div className="space-y-1 rounded-lg bg-surface-sunken p-3">
      <p className="text-xs text-text-muted">{t('organizer.downloads')} /</p>
      <strong className="block text-lg font-semibold">{AUTO_INBOX}</strong>
      <p>{t('organizer.next')}</p>
    </div>
  );
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4" data-organizer>
      {prompting && (
        <AccessDialog title={t('organizer.ask', { name: root.name })} busy={busy} onCancel={dismiss}>
          <div className="space-y-2 text-sm">
            {awaitingPicker ? (
              inboxGuide
            ) : (
              <>
                <p>{t('organizer.quick')}</p>
                {location}
                {!inside && inboxGuide}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={draft.notify}
                    onChange={() => setDraft({ ...draft, notify: !draft.notify })}
                  />
                  {t('organizer.notify')}
                </label>
              </>
            )}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={dismiss}>
                {t('organizer.later')}
              </Button>
              <Button variant="primary" disabled={busy} onClick={() => (awaitingPicker ? pick(true) : prepare())}>
                {busy
                  ? t('common.loading')
                  : inside
                    ? t('organizer.start')
                    : t('organizer.selectInbox', { name: AUTO_INBOX })}
              </Button>
            </div>
          </div>
        </AccessDialog>
      )}
      <h2 className="text-sm font-semibold">{t('organizer.title')}</h2>
      <p className="text-xs text-text-muted">{t('organizer.intro')}</p>
      {!editing ? (
        <>
          {!prompting && location}
          <p className="text-xs text-text-muted">{t('organizer.probe')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={busy || blocked} onClick={() => setOffer(true)}>
              {t('organizer.link', { name: root.name })}
            </Button>
            <Button variant="ghost" disabled={busy || blocked} onClick={() => prepare()}>
              {t('organizer.custom')}
            </Button>
          </div>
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
                  {!prompting && location}
                  <Button size="sm" disabled={busy || blocked} onClick={() => prepare()}>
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
      {!prompting && error && (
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
