// 옵션의 "학습한 사이트"(PLAN.md 11.6의 2, 5.5): 팝업에서 학습시킨 사이트의 읽기 규칙을 보고, 고치고, 지운다.
// 고친 규칙은 저장 전에 화면에서 한 번, 백그라운드에서 다시 한 번 검사한다(core/sites/user-adapter). 새 사이트는 여기서
// 만들지 않는다(팝업에서 그 사이트 페이지를 보며 학습한다).
import { useEffect, useId, useState } from 'react';
import { browser } from 'wxt/browser';
import { PAPER_MESSAGES } from '../../core/messaging/messages';
import { checkLearnedAdapter, type LearnedAdapter } from '../../core/sites/user-adapter';
import { Button } from '../components/Button';
import { t } from '../i18n';
import { useStatus } from '../popup/parts';

export interface LearnedEntry extends LearnedAdapter {
  host: string;
  at: number;
}

export interface LearnedSitesApi {
  list(): Promise<LearnedEntry[]>;
  /** adapter가 null이면 지운다 */
  save(host: string, adapter: LearnedAdapter | null): Promise<boolean>;
}

export const browserLearnedSitesApi: LearnedSitesApi = {
  async list() {
    try {
      const response = (await browser.runtime.sendMessage({ type: PAPER_MESSAGES.LIST_USER_ADAPTERS })) as {
        adapters?: LearnedEntry[];
      } | null;
      return Array.isArray(response?.adapters) ? response.adapters : [];
    } catch {
      return [];
    }
  },
  async save(host, adapter) {
    try {
      const response = (await browser.runtime.sendMessage({
        type: PAPER_MESSAGES.SET_USER_ADAPTER,
        host,
        adapter,
      })) as {
        success?: boolean;
      } | null;
      return Boolean(response?.success);
    } catch {
      return false;
    }
  },
};

const ruleText = (entry: LearnedAdapter) =>
  JSON.stringify(
    { ...(entry.fields ? { fields: entry.fields } : {}), ...(entry.labels ? { labels: entry.labels } : {}) },
    null,
    2,
  );

function Editor({
  entry,
  onSave,
  onCancel,
}: {
  entry: LearnedEntry;
  onSave: (adapter: LearnedAdapter) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => ruleText(entry));
  const [errors, setErrors] = useState<string[]>([]);
  const submit = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setErrors([t('options.learned.notJson')]);
      return;
    }
    const checked = checkLearnedAdapter(parsed);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    onSave(checked.adapter);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-text-muted">
        {t('options.learned.editLabel', { host: entry.host })}
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={10}
        spellCheck={false}
        className="rounded-md border border-border bg-surface-raised p-2 font-mono text-xs text-text"
      />
      {errors.length ? (
        <ul className="list-disc pl-4 text-xs text-danger" role="alert">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-1.5">
        <Button size="sm" onClick={submit}>
          {t('options.learned.save')}
        </Button>
        <Button size="sm" onClick={onCancel}>
          {t('options.learned.cancel')}
        </Button>
      </div>
    </div>
  );
}

export function LearnedSites({ api = browserLearnedSitesApi }: { api?: LearnedSitesApi }) {
  const [entries, setEntries] = useState<LearnedEntry[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [status, showStatus] = useStatus();

  const reload = () => api.list().then(setEntries);
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const save = async (host: string, adapter: LearnedAdapter | null) => {
    const ok = await api.save(host, adapter);
    showStatus(ok ? t(adapter ? 'options.learned.saved' : 'options.learned.deleted') : t('options.learned.failed'));
    if (ok) {
      setEditing(null);
      await reload();
    }
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-text">{t('options.learned.title')}</h2>
      <p className="text-xs text-text-muted">{t('options.learned.hint')}</p>
      {entries && !entries.length ? <p className="text-xs text-text-muted">{t('options.learned.empty')}</p> : null}
      <ul className="flex flex-col gap-2">
        {(entries ?? []).map((entry) => (
          <li key={entry.host} className="flex flex-col gap-1 rounded-md border border-border p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium text-text">{entry.host}</span>
              <span className="text-xs text-text-muted">
                {[...Object.keys(entry.fields ?? {}), ...Object.values(entry.labels ?? {})].join(', ')}
              </span>
              <span className="ml-auto flex gap-1.5">
                <Button size="sm" onClick={() => setEditing(entry.host)}>
                  {t('options.learned.edit')}
                </Button>
                <Button size="sm" onClick={() => void save(entry.host, null)}>
                  {t('options.learned.delete')}
                </Button>
              </span>
            </div>
            {editing === entry.host ? (
              <Editor
                entry={entry}
                onSave={(adapter) => void save(entry.host, adapter)}
                onCancel={() => setEditing(null)}
              />
            ) : null}
          </li>
        ))}
      </ul>
      {status}
    </section>
  );
}
