// 옵션 "폴더 정리" 탭의 다운로드 후 자동 보정(PLAN.md 12.5, 6.9, 기본 꺼짐). 켜기·끄기, 켤 수 있는 조건(저장 폴더 = 고른 폴더),
// 전송 알림(Crossref·모델), 크롬 다운로드 목록의 "파일 없음" 안내, 최근 결과. 바꾼 것은 이름 바꾸기의 "되돌리기"로 돌린다.
import { useEffect, useRef, useState } from 'react';
import { autoFixReadiness, type AutoFixLogEntry, type AutoFixSkip } from '../../core/library/auto-fix';
import type { FolderStatus } from '../../core/library/folder-status';
import type { StoredFolder } from '../../core/library/folder-store';
import type { VaultProvider } from '../../core/vault/vault';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { formatTime } from '../llm/usage';
import { createBrowserAutoFixApi, type AutoFixApi, type AutoFixState } from './auto-fix-api';

const READINESS_KEYS = {
  'no-folder': 'options.library.autoFix.notReady.noFolder',
  'no-download-folder': 'options.library.autoFix.notReady.noDownloadFolder',
  'year-folder': 'options.library.autoFix.notReady.yearFolder',
  mismatch: 'options.library.autoFix.notReady.mismatch',
} as const;

const SKIP_KEYS = {
  permission: 'options.library.autoFix.skip.permission',
  off: 'options.library.autoFix.skip.off',
  'not-in-folder': 'options.library.autoFix.skip.notInFolder',
  unresolved: 'options.library.autoFix.skip.unresolved',
  'needs-user': 'options.library.autoFix.skip.needsUser',
  'rename-failed': 'options.library.autoFix.skip.renameFailed',
  journal: 'options.library.autoFix.skip.journal',
} as const satisfies Record<AutoFixSkip, string>;

const PROVIDER_KEYS = {
  openai: 'options.library.rename.provider.openai',
  anthropic: 'options.library.rename.provider.anthropic',
  google: 'options.library.rename.provider.google',
  openai_compatible: 'options.library.rename.provider.compatible',
} as const satisfies Record<VaultProvider, string>;

function resultText(entry: AutoFixLogEntry): string {
  if (entry.status === 'renamed') return t('options.library.autoFix.renamed', { name: entry.to ?? '' });
  if (entry.status === 'unchanged') return t('options.library.autoFix.unchanged');
  return t(SKIP_KEYS[entry.reason ?? 'off']);
}

let defaultApi: AutoFixApi | null = null;

export function AutoFixSection({
  folder,
  status,
  api,
}: {
  folder: StoredFolder | null;
  status: FolderStatus;
  api?: AutoFixApi;
}) {
  const [lib] = useState(() => api ?? (defaultApi ??= createBrowserAutoFixApi()));
  const [state, setState] = useState<AutoFixState | null>(null);
  const [error, setError] = useState<'read' | 'save' | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const requestSequence = useRef(0);

  useEffect(() => {
    let active = true;
    const sequence = requestSequence;
    const load = () => {
      const request = ++sequence.current;
      void lib.load().then(
        (next) => {
          if (active && request === sequence.current) {
            setState(next);
            setError(null);
          }
        },
        () => active && request === sequence.current && setError('read'),
      );
    };
    load();
    const stop = lib.watch(load);
    return () => {
      active = false;
      sequence.current++;
      stop();
    };
  }, [lib, reloadVersion]);

  const readError = (
    <div role="alert" className="flex items-center gap-2 text-sm text-danger">
      {t('options.library.autoFix.readFailed')}
      <Button size="sm" onClick={() => setReloadVersion((version) => version + 1)}>
        {t('popup.paper.retryRead')}
      </Button>
    </div>
  );
  if (!state) return error === 'read' ? readError : null;
  const readiness = autoFixReadiness(state.downloadFolder, folder);
  const folderName = folder?.name ?? '';
  const ready = readiness === 'ready';
  const toggle = (enabled: boolean) => {
    const request = ++requestSequence.current;
    setError(null);
    void lib.save(enabled).then(
      () => request === requestSequence.current && setState((prev) => (prev ? { ...prev, enabled } : prev)),
      () => request === requestSequence.current && setError('save'),
    );
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="library-autofix-title" data-autofix>
      <h2 id="library-autofix-title" className="text-sm font-semibold text-text">
        {t('options.library.autoFix.title')}
      </h2>
      <p className="text-xs text-text-muted">
        {t('options.library.autoFix.intro', { folder: state.downloadFolder || '—' })}
      </p>
      <p className="text-xs text-text-muted" data-notice="autofix">
        {state.useCrossref
          ? t('options.library.autoFix.noticeCrossref')
          : t('options.library.autoFix.noticeNoCrossref')}{' '}
        {state.external
          ? t('options.library.autoFix.noticeExternal', { provider: t(PROVIDER_KEYS[state.external]) })
          : t('options.library.autoFix.noticeBuiltin')}
      </p>
      <p className="text-xs text-text-muted">{t('options.library.autoFix.downloadList')}</p>
      <label className="flex items-center gap-2 text-sm text-text">
        <input
          type="checkbox"
          data-autofix-toggle
          checked={state.enabled}
          // 켤 수 없을 때도 끄기는 된다
          disabled={error === 'read' || (!ready && !state.enabled)}
          onChange={(event) => toggle(event.target.checked)}
        />
        {t('options.library.autoFix.toggle')}
      </label>
      {!ready ? (
        <p className="text-xs text-danger" data-autofix-ready={readiness}>
          {readiness === 'mismatch'
            ? t(READINESS_KEYS.mismatch, { name: folderName, folder: state.downloadFolder })
            : readiness === 'no-download-folder'
              ? t(READINESS_KEYS['no-download-folder'], { name: folderName })
              : t(READINESS_KEYS[readiness])}
        </p>
      ) : null}
      {state.enabled && ready && status !== 'persistent' ? (
        <p className="text-xs text-text-muted" data-autofix-permission>
          {t('options.library.autoFix.needsPersistent')}
        </p>
      ) : null}
      {state.log.length ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold text-text">{t('options.library.autoFix.recent')}</h3>
          <ul className="flex flex-col gap-0.5 text-xs text-text">
            {state.log.map((entry) => (
              <li key={`${entry.at}-${entry.downloadId}`} className="break-all" data-autofix-line={entry.status}>
                <span className="text-text-muted">{formatTime(entry.at)}</span> {entry.file} — {resultText(entry)}
              </li>
            ))}
          </ul>
          <p className="text-xs text-text-muted">{t('options.library.autoFix.undoHint')}</p>
        </div>
      ) : null}
      {error === 'read' ? (
        readError
      ) : error === 'save' ? (
        <p className="text-sm text-danger">{t('options.library.autoFix.saveFailed')}</p>
      ) : null}
    </section>
  );
}
