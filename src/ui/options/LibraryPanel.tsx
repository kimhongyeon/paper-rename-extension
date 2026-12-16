// 옵션의 "폴더 정리" 탭(PLAN.md 12.4, 6.2): 정리할 폴더 고르기·권한·연결 끊기. 6.5: 이름 바꾸기(FolderRename). 분류는 6.6~6.8에서 더한다.
// 6.9: 다운로드 후 자동 보정(AutoFixSection).
// - 폴더 선택 창과 권한 요청은 클릭 처리의 맨 처음에 부른다(크롬은 첫 await에서 사용자 동작을 잃는다).
// - 다운로드·문서·데스크톱·홈 폴더 자체는 크롬이 막으므로 하위 폴더를 고르게 안내한다(12.1 결과).
// - "지금 허용"이 지속 권한인지는 브라우저 시작 때의 기록으로만 안다(startup-access).
import { useCallback, useEffect, useRef, useState } from 'react';
import { folderStatus, type FolderStatus } from '../../core/library/folder-status';
import type { FolderAccess, StoredFolder } from '../../core/library/folder-store';
import type { StartupAccess } from '../../core/library/startup-access';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { browser } from 'wxt/browser';
import { RESUME_ORGANIZER, ORGANIZER, inboxStore } from '../../core/library/organizer-config';
import { OrganizerPanel } from './OrganizerPanel';
import { AutoFixSection } from './AutoFixSection';
import type { AutoFixApi } from './auto-fix-api';
import { FolderRename } from './FolderRename';
import { createBrowserLibraryApi, type LibraryApi } from './library-api';
import type { RenameApi } from './rename-api';

const STATUS_KEYS = {
  persistent: 'options.library.statusPersistent',
  session: 'options.library.statusSession',
  'needs-permission': 'options.library.statusNeedsPermission',
  unusable: 'options.library.statusUnusable',
} as const satisfies Record<Exclude<FolderStatus, 'none'>, string>;

interface State {
  folder: StoredFolder | null;
  access: FolderAccess | null;
  startup: StartupAccess | null;
}

let defaultApi: LibraryApi | null = null;

export function LibraryPanel({
  api,
  renameApi,
  autoFixApi,
}: {
  api?: LibraryApi;
  renameApi?: RenameApi;
  autoFixApi?: AutoFixApi;
}) {
  const [lib] = useState(() => api ?? (defaultApi ??= createBrowserLibraryApi()));
  const [state, setState] = useState<State | null>(null);
  const [picked, setPicked] = useState<number>();
  const [readError, setReadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // 설정 탭이 워커의 시작 시 권한 검사보다 먼저 열릴 수 있다. 이전 조회가
  // 늦게 끝나더라도 새 권한이나 연결 해제 상태를 덮지 않는다.
  const requests = useRef({ generation: 0 });
  const reload = useCallback(async () => {
    const current = ++requests.current.generation;
    try {
      const folder = await lib.load();
      const [access, startup] = await Promise.all([folder ? lib.access(folder.handle) : null, lib.startup()]);
      if (current === requests.current.generation) {
        setState({ folder, access, startup });
        setReadError(false);
      }
    } catch {
      if (current === requests.current.generation) setReadError(true);
    }
  }, [lib]);

  useEffect(() => {
    const pending = requests.current;
    let active = true;
    const stop = lib.watchStartup?.(() => void reload());
    void Promise.resolve().then(() => {
      if (active) void reload();
    });
    return () => {
      active = false;
      pending.generation++;
      stop?.();
    };
  }, [lib, reload]);

  const pick = () => {
    const picking = lib.pick();
    setBusy(true);
    void picking.then(async (result) => {
      setBusy(false);
      if (result.ok) {
        setPicked(result.folder.pickedAt);
        setMessage({ tone: 'ok', text: t('options.library.picked', { name: result.folder.name }) });
      } else if (result.reason === 'unsupported') setMessage({ tone: 'error', text: t('options.library.unsupported') });
      else if (result.reason === 'error') setMessage({ tone: 'error', text: t('options.library.pickFailed') });
      await reload();
    });
  };

  const request = (folder: StoredFolder) => {
    const asking = lib.request(folder.handle);
    setBusy(true);
    void asking.then(async (access) => {
      if (access === 'granted') await browser.storage.session.set({ [RESUME_ORGANIZER]: Date.now() });
      setBusy(false);
      setMessage(
        access === 'granted'
          ? { tone: 'ok', text: t('options.library.granted') }
          : { tone: 'error', text: t('options.library.notGranted') },
      );
      await reload();
    });
  };

  const clear = async () => {
    setBusy(true);
    try {
      await lib.clear();
      await browser.storage.local.remove(ORGANIZER);
      await inboxStore()
        .clear()
        .catch(() => undefined);
      setMessage({ tone: 'ok', text: t('options.library.cleared') });
    } catch {
      setMessage({ tone: 'error', text: t('options.library.clearFailed') });
    } finally {
      setBusy(false);
      await reload();
    }
  };

  if (readError)
    return (
      <div role="alert" className="flex items-center gap-2 text-sm text-danger">
        {t('options.library.folderReadFailed')}
        <Button size="sm" onClick={() => void reload()}>
          {t('popup.paper.retryRead')}
        </Button>
      </div>
    );
  if (!state) return <p className="text-sm text-text-muted">{t('common.loading')}</p>;
  const folder = state.folder;
  const status = folderStatus(folder, state.access, state.startup);
  const name = folder?.name ?? '';

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="library-folder-title">
        <h2 id="library-folder-title" className="text-sm font-semibold text-text">
          {t('options.library.folderTitle')}
        </h2>
        <p className="text-xs text-text-muted">{t('options.library.intro')}</p>
        <p className="text-xs text-text-muted">{t('options.library.pickHint')}</p>
        <p className="text-sm text-text" data-status={status}>
          {status === 'none' ? t('options.library.statusNone') : t(STATUS_KEYS[status], { name })}
        </p>
        {status === 'session' ? <p className="text-xs text-text-muted">{t('options.library.sessionHint')}</p> : null}
        {status === 'needs-permission' ? (
          <p className="text-xs text-text-muted">{t('options.library.everyVisitHint')}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {folder && status === 'needs-permission' ? (
            <Button variant="primary" disabled={busy} onClick={() => request(folder)}>
              {t('options.library.request')}
            </Button>
          ) : null}
          <Button
            variant={status === 'none' || status === 'unusable' ? 'primary' : 'secondary'}
            disabled={busy}
            onClick={pick}
          >
            {status === 'none' ? t('options.library.pick') : t('options.library.pickOther')}
          </Button>
          {state.folder ? (
            <Button disabled={busy} onClick={() => void clear()}>
              {t('options.library.clear')}
            </Button>
          ) : null}
        </div>
        {message ? (
          <p role="status" className={`text-sm ${message.tone === 'error' ? 'text-danger' : 'text-text'}`}>
            {message.text}
          </p>
        ) : null}
      </section>
      {state.folder && (
        <OrganizerPanel
          key={'auto' + state.folder.pickedAt}
          newlyPicked={picked === state.folder.pickedAt}
          root={state.folder}
          rootStatus={status}
          legacy={<AutoFixSection folder={state.folder} status={status} api={autoFixApi} />}
        />
      )}
      {state.folder && (status === 'persistent' || status === 'session') ? (
        // 다른 폴더를 고르면 처음부터(key)
        <FolderRename key={state.folder.pickedAt} folder={state.folder} api={renameApi} />
      ) : null}
    </div>
  );
}
